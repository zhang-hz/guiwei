#!/usr/bin/env bash
# 未启用 OSS 环境的隔离本地归档备份（部署前数据点；由 `ops deploy` 在写路径开头调用）。
#
# 职责：在目标根目录 `backups-local/<UTC 时间>-<标签>/` 生成数据库自定义转储、媒体归档、
# 元数据、manifest 与 SHA256SUMS，并在目录原子落盘后自校验（摘要复算、`pg_restore --list`
# 可读、媒体 tar 完整、清单字段一致）。既是 `ops deploy` 的部署前数据点，也是 dev 上
# `ops backup` 的隔离归档实现；仅用于未启用 OSS 的环境（当前为 dev/.51）。
#
# 边界：不访问 OSS/CDN、不读取或打印 secrets 内容、不修改数据库与应用容器；不执行恢复，
# 不替代 `ops restore`/`ops drill`；production（OSS 已启用）调用会被拒绝，必须走 `ops backup`
# 的 OSS 权威链路。清理只作用于本目录内按时间命名的归档，不删除 `current`/`previous` 引用。
#
# 依赖方向：`_env.sh` → `_lib.sh` → `_local-archive.sh` → 本脚本；`deploy.sh` 与
# `ops-backup.sh` 只消费本脚本的输出与 `backup-local.json`。
# 禁止本脚本 source `deploy.sh` 或反向修改环境固定表。
#
# 关键不变量：
# - **口径偏差**：本地归档不是生产 OSS 权威存储，只用于 dev 部署前数据点；证据必须标注
#   `authority=local-archive-deviation`，不得被解释为生产备份合规；
# - 归档目录在成功且校验通过后才原子改名为最终名；失败保留 `.failed-*` 现场，不冒充成功；
# - 同一时间只有一次本地归档（`.backup-local.lock`）；不写 `ops/backup.json`（那是 OSS 语义）；
# - 保留最近 N 份（默认 5）按 UTC 时间命名的归档；`--no-prune` 跳过清理。
#
# 用法：ops-backup-local.sh [--label L] [--release R] [--no-prune] [--verify-only DIR]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_local-archive.sh
source "$SCRIPT_DIR/_local-archive.sh"
needs_root
require_file "$ENV_FILE"

LABEL="pre-deploy"
RELEASE=""
NO_PRUNE=0
VERIFY_ONLY=""
KEEP="${OPS_LOCAL_BACKUP_KEEP:-5}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --label) LABEL="${2:?}"; shift 2 ;;
    --release) RELEASE="${2:?}"; shift 2 ;;
    --no-prune) NO_PRUNE=1; shift ;;
    --verify-only) VERIFY_ONLY="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,25p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
case "$LABEL" in (*[!A-Za-z0-9._-]*) die "--label 只允许字母/数字/._-" ;; esac
case "$KEEP" in (*[!0-9]*|'') die "保留份数必须是非负整数" ;; esac
if [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
  die_prereq "本环境已启用 OSS：部署前备份必须使用 ops backup（唯一权威存储），不使用本地归档"
fi

LOCAL_ROOT="$ROOT/backups-local"
mkdir -p "$LOCAL_ROOT"
chmod 700 "$LOCAL_ROOT"

if [ -n "$VERIFY_ONLY" ]; then
  local_archive_verify "$VERIFY_ONLY" || exit "$OPS_EXIT_FAIL"
  log "本地归档校验通过：$VERIFY_ONLY"
  echo "OPS_LOCAL_BACKUP_VERIFIED=$(basename "$VERIFY_ONLY")"
  exit 0
fi

exec 9>"$OPS_DIR/.backup-local.lock"
flock -n 9 || die_env "另一个本地归档正在执行（$OPS_DIR/.backup-local.lock）"

START_TS=$(date +%s)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
NOW_ISO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
NAME="$STAMP-$LABEL"
WORK="$LOCAL_ROOT/.work-$NAME-$$"
TARGET="$LOCAL_ROOT/$NAME"
[ -e "$TARGET" ] && die "归档已存在（时间戳碰撞）：$TARGET"
mkdir -p "$WORK"
chmod 700 "$WORK"
FINISHED=0
cleanup() {
  if [ "$FINISHED" -eq 0 ] && [ -d "$WORK" ]; then
    mv "$WORK" "$LOCAL_ROOT/.failed-$NAME" 2>/dev/null || true
    log "WARN  本地归档失败，现场保留：$LOCAL_ROOT/.failed-$NAME" >&2
  fi
}
trap cleanup EXIT

log "本地归档备份开始（dev 隔离归档；非生产 OSS 权威口径）：name=$NAME"

DB_USER=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
DB_NAME=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
[ -n "$DB_USER" ] && [ -n "$DB_NAME" ] || die "无法读取数据库连接参数（容器/连接）"

log "1/5 pg_dump（单事务快照）"
compose exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-privileges -Fc > "$WORK/db.dump"
[ -s "$WORK/db.dump" ] || die "db.dump 为空"
chmod 600 "$WORK/db.dump"

log "2/5 媒体归档"
MEDIA_FILES=0
if [ -d "$ROOT/data/files" ]; then
  tar -czf "$WORK/media.tgz" -C "$ROOT/data" files
  MEDIA_FILES=$(find "$ROOT/data/files" -type f | wc -l | tr -d '[:space:]')
else
  log "WARN  媒体目录不存在，归档空包"
  tar -czf "$WORK/media.tgz" -T /dev/null
fi
chmod 600 "$WORK/media.tgz"

log "3/5 数据库版本与业务计数元数据"
DB_ROW=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
  "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations" 2>/dev/null | tr -d '[:space:]' || true)
DB_MAX=${DB_ROW%%|*}
DB_COUNT=${DB_ROW##*|}
[ -n "$DB_MAX" ] && [ -n "$DB_COUNT" ] || die "无法读取迁移版本"
TABLE_COUNT=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc \
  "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'" | tr -d '[:space:]')
COUNT_OR_ZERO() {
  local table="$1" value
  value=$(compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -tAc "select count(*) from \"$table\"" 2>/dev/null | tr -d '[:space:]' || true)
  printf '%s\n' "${value:-0}"
}
# 0039 后模型库表：本地归档在迁移前创建（旧 schema 尚无 0037 模型库表），计数缺失按 0；
# 恢复侧用同样的“表存在才比较”语义，保证升级前备份仍可被当前控制面演练/校验。
CLAY_MODELS=$(COUNT_OR_ZERO clay_models)
CLAY_MODEL_REVISIONS=$(COUNT_OR_ZERO clay_model_revisions)
MODELS=$(COUNT_OR_ZERO models)
MODEL_REVISIONS=$(COUNT_OR_ZERO model_revisions)
MODEL_TARGETS=$(COUNT_OR_ZERO model_targets)
MODEL_BATCHES=$(COUNT_OR_ZERO model_batches)
MODEL_RUNS=$(COUNT_OR_ZERO model_runs)
LIBRARY_STATE=$(COUNT_OR_ZERO library_state)
USERS=$(COUNT_OR_ZERO users)
FAMILIES=$(COUNT_OR_ZERO families)
ITEMS=$(COUNT_OR_ZERO items)
IMAGE_TAG=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG); IMAGE_TAG=${IMAGE_TAG:-unknown}
SITE_CURRENT=""
[ -e "$SITE/current" ] && SITE_CURRENT=$(basename "$(readlink -e "$SITE/current" 2>/dev/null || true)")
cat > "$WORK/metadata.env" <<EOF
created_at_utc=$STAMP
label=$LABEL
environment=$OPS_ENV_NAME
host=$(hostname)
image_tag=$IMAGE_TAG
release=${RELEASE:-}
site_current=$SITE_CURRENT
schema_migrations_count=$DB_COUNT
schema_max_version=$DB_MAX
table_count=$TABLE_COUNT
clay_models_db=$CLAY_MODELS
clay_model_revisions_db=$CLAY_MODEL_REVISIONS
models_db=$MODELS
model_revisions_db=$MODEL_REVISIONS
model_targets_db=$MODEL_TARGETS
model_batches_db=$MODEL_BATCHES
model_runs_db=$MODEL_RUNS
library_state_db=$LIBRARY_STATE
users_db=$USERS
families_db=$FAMILIES
items_db=$ITEMS
media_file_count=$MEDIA_FILES
authority=local-archive-deviation
oss_enabled=false
EOF
chmod 600 "$WORK/metadata.env"

log "4/5 manifest 与 SHA256SUMS"
python3 - "$WORK" "$STAMP" "$LABEL" "$OPS_ENV_NAME" "$ROOT" "${RELEASE:-}" "$IMAGE_TAG" "$SITE_CURRENT" \
  "$DB_MAX" "$DB_COUNT" "$MEDIA_FILES" <<'PY'
import hashlib, json, os, sys
(work, stamp, label, environment, root, release, image_tag, site_current,
 db_max, db_count, media_files) = sys.argv[1:12]
files = []
for name in ('db.dump', 'media.tgz', 'metadata.env'):
    path = os.path.join(work, name)
    digest = hashlib.sha256()
    size = 0
    with open(path, 'rb') as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(chunk)
            size += len(chunk)
    files.append({'name': name, 'size': size, 'sha256': digest.hexdigest()})
manifest = {
    'schemaVersion': 1,
    'backupId': f'{stamp}-{label}',
    'label': label,
    'createdAt': stamp,
    'environment': environment,
    'root': root,
    'release': release or None,
    'imageTag': image_tag,
    'siteCurrent': site_current or None,
    'database': {'maxVersion': db_max, 'appliedCount': int(db_count)},
    'media': {'files': int(media_files)},
    'files': files,
    'authority': 'local-archive-deviation',
    'authorityNote': 'dev 本地归档偏差，非生产 OSS 权威口径',
}
with open(os.path.join(work, 'manifest.json'), 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, ensure_ascii=False, indent=2, sort_keys=True)
    handle.write('\n')
PY
chmod 600 "$WORK/manifest.json"
( cd "$WORK" && sha256sum db.dump media.tgz metadata.env manifest.json > SHA256SUMS )
chmod 600 "$WORK/SHA256SUMS"

log "5/5 自校验（摘要复算 / pg_restore 可读 / 媒体归档完整）"
local_archive_verify "$WORK" || die "本地归档自校验失败"
mv "$WORK" "$TARGET"
chmod 700 "$TARGET"
FINISHED=1

# 保留清理：只处理本目录内按 UTC 时间命名且带标签的归档；不删除 current/previous 引用。
# 最新归档与最近成功演练/恢复引用的归档始终保留，避免清理掉唯一有效恢复点。
if [ "$NO_PRUNE" -eq 0 ]; then
  [ "$KEEP" -ge 1 ] || KEEP=1
  PROTECTED_IDS=$(python3 - "$OPS_DIR/backup-local.json" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    data = {}
ids = []
for key in ('lastDrill', 'lastRestore'):
    value = (data.get(key) or {}).get('backupId')
    if value:
        ids.append(str(value))
print('\n'.join(ids))
PY
)
  mapfile -t ARCHIVES < <(find "$LOCAL_ROOT" -maxdepth 1 -mindepth 1 -type d -name '[0-9]*-*' \
    ! -name '.work-*' ! -name '.failed-*' -printf '%f\n' | sort -r)
  if [ "${#ARCHIVES[@]}" -gt "$KEEP" ]; then
    for old in "${ARCHIVES[@]:$KEEP}"; do
      if printf '%s\n' "$PROTECTED_IDS" | grep -Fxq "$old"; then
        log "保留最近演练/恢复引用归档：$old"
        continue
      fi
      rm -rf "${LOCAL_ROOT:?}/$old"
      log "清理超出保留份数的本地归档：$old"
    done
  fi
fi

DB_BYTES=$(stat -c %s "$TARGET/db.dump")
MEDIA_BYTES=$(stat -c %s "$TARGET/media.tgz")
TOTAL_BYTES=$(du -sb "$TARGET" | awk '{print $1}')
DB_SHA=$(awk '$2=="db.dump"{print $1}' "$TARGET/SHA256SUMS")
ELAPSED=$(( $(date +%s) - START_TS ))
SEG=$(mktemp)
python3 - "$SEG" "$NOW_ISO" "$NAME" "$TARGET" "$DB_MAX" "$DB_COUNT" "$DB_BYTES" "$MEDIA_BYTES" \
  "$MEDIA_FILES" "$KEEP" "${RELEASE:-}" "$OPS_DIR/backup-local.json" <<'PY'
import json, sys
(target, now_iso, name, path, db_max, db_count, db_bytes, media_bytes, media_files, keep, release, existing) = sys.argv[1:13]
try:
    old = json.load(open(existing, encoding='utf-8'))
except Exception:
    old = {}
json.dump({
    'lastLocalBackup': {
        'at': now_iso,
        'status': 'ok',
        'backupId': name,
        'path': path,
        'schemaMaxVersion': db_max,
        'schemaMigrationsCount': int(db_count),
        'dbBytes': int(db_bytes),
        'mediaBytes': int(media_bytes),
        'mediaFiles': int(media_files),
        'verified': True,
        'release': release or None,
    },
    'lastVerify': old.get('lastVerify'),
    'lastDrill': old.get('lastDrill'),
    'lastRestore': old.get('lastRestore'),
    'retention': {'keep': int(keep)},
    'authority': 'local-archive-deviation',
    'authorityNote': 'dev 本地归档偏差，非生产 OSS 权威口径',
}, open(target, 'w', encoding='utf-8'), ensure_ascii=False)
PY
mkdir -p "$OPS_DIR"
ops_ops_dir_mode_enforce
ops_segment_set backup-local < "$SEG" || log "WARN  写 ops/backup-local.json 失败"
rm -f "$SEG"
ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
log "本地归档完成且校验通过：$TARGET（db=${DB_BYTES}B media=${MEDIA_BYTES}B total=${TOTAL_BYTES}B files=$MEDIA_FILES，schema=$DB_MAX，${ELAPSED}s）"
ops_audit_append backup success "authority=local-archive-deviation label=$LABEL db=${DB_BYTES}B media=${MEDIA_BYTES}B objects=5" "$TARGET" || true
echo "OPS_LOCAL_BACKUP_OK=$TARGET"
echo "OPS_LOCAL_BACKUP_ID=$NAME"
echo "OPS_LOCAL_BACKUP_DB_SHA256=$DB_SHA"
echo "OPS_LOCAL_BACKUP_TOTAL_BYTES=$TOTAL_BYTES"
echo "OPS_LOCAL_BACKUP_SECONDS=$ELAPSED"
