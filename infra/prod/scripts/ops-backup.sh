#!/usr/bin/env bash
# 全量备份入口：OSS 启用环境写 OSS（唯一权威存储）；未启用 OSS 的 dev 写隔离本地归档。
#
# 约定（见 docs/architecture/operations/devops-platform.md §4、backup-restore.md §3.1）：
# - 过程目录只用于单次备份（成功后删除，失败保留供排障，由 ops gc 清理）；
# - 唯一权威存储在 OSS（保留 30 天，bucket lifecycle 与应用清理同口径）；不保留本地全量/PITR/WAL；
# - 上传后做远端逐文件 size/ETag 对账，写 ops/backup.json + ops/status.json（管理台数据源）；
# - 过程目录分载荷目录与辅助目录：载荷目录只含固定 5 个上传对象（db.dump、media.tgz、
#   metadata.env、manifest.json、SHA256SUMS），日志/基线判定件/对象清单放辅助目录，
#   不参与上传，也不进入 backup.json.objects；
# - 数据库基线由 backup-baseline.py 判定：fresh 部署的最小 seed 基线允许备份并标注
#   `baseline=fresh-minimal`，真正空库与半初始化 seed 拒绝；判定不接受旁路开关；
# - 失败只追加 `lastFailure`，不覆盖既有 lastBackup/lastVerify/lastDrill/retention
#   （backup-state.py 的失败安全合并）。
# 用法：ops backup [--label L] [--no-prune]
# dev（未启用 OSS）委托 `ops-backup-local.sh`，归档标注 `authority=local-archive-deviation`，
# 不写 `ops/backup.json`（OSS 语义）；证据不得当作生产备份合规。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_oss.sh
source "$SCRIPT_DIR/_oss.sh"
needs_root
require_file "$ENV_FILE"

LABEL="manual"
NO_PRUNE=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --label) LABEL="${2:?}"; shift 2 ;;
    --no-prune) NO_PRUNE=1; shift ;;
    -h|--help) echo "用法：ops backup [--label L] [--no-prune]"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
case "$LABEL" in (*[!A-Za-z0-9._-]*) die "--label 只允许字母/数字/._-" ;; esac

# 未启用 OSS 的环境没有远端权威存储：`ops backup` 的公开语义保持为“生成可校验恢复点”，
# 落到隔离本地归档并明确标注偏差，而不是直接拒绝，避免 dev 备份/校验/演练链路断裂。
if [ "$OPS_ENV_OSS_ENABLED" != "1" ]; then
  LOCAL_ARGS=(--label "$LABEL")
  [ "$NO_PRUNE" -eq 1 ] && LOCAL_ARGS+=(--no-prune)
  exec bash "$SCRIPT_DIR/ops-backup-local.sh" "${LOCAL_ARGS[@]}"
fi

oss_load_config || die "OSS 未配置或不可用（检查目标环境 backup-oss.env 与 secrets/ossutilconfig）"
mkdir -p "$OPS_DIR" "$BACKUP_WORK_ROOT"
# ops 根目录是控制面共享入口，production 期望 755；备份只写自己的锁/状态文件（0600），
# 不通过收紧根目录来保护备份数据，否则 doctor 的 ops_mode 会失败。
ops_ops_dir_mode_enforce
exec 9>"$OPS_DIR/.backup.lock"
flock -n 9 || die "另一个备份正在执行（$OPS_DIR/.backup.lock）"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
NOW_ISO=$(date -u +%Y-%m-%dT%H:%M:%SZ)
NAME="$STAMP-$LABEL"
REMOTE_DIR="$OSS_BACKUP_URI/$NAME"
WORK=$(mktemp -d "$BACKUP_WORK_ROOT/example-backup.XXXXXX")
# 辅助目录：基线判定输入输出、对象清单、状态合并日志等只供当前运行诊断使用。
# 与 WORK 分离是硬约束——WORK 会被整体上传，辅助文件进入 WORK 会变成远端对象，
# 对象清单若把自己列进去，ops verify 会永远报“远端缺少对象 objects.tsv”。
# 目录名保持 example-backup.* 前缀，失败现场由 ops gc 按该模式回收。
AUX=$(mktemp -d "$BACKUP_WORK_ROOT/example-backup.aux.XXXXXX")
chmod 700 "$WORK" "$AUX"
RC_OK=0
CURRENT_STAGE="dump"
cleanup() {
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    rm -rf "$WORK" "$AUX"
  else
    log "WARN  备份失败，过程目录保留供排障：载荷 $WORK、日志/清单 $AUX（由 ops gc 清理）"
  fi
  if [ "$RC_OK" -eq 0 ] && [ "$rc" -ne 0 ]; then
    local seg
    seg=$(mktemp "$AUX/failure-state.XXXXXX")
    if python3 "$SCRIPT_DIR/backup-state.py" backup-failure \
        --state "$OPS_DIR/backup.json" --now "$NOW_ISO" --label "$LABEL" \
        --remote-dir "$REMOTE_DIR" --error "backup failed" --stage "$CURRENT_STAGE" \
        > "$seg" 2>> "$AUX/failure-state.log"; then
      ops_segment_set backup < "$seg" || log "WARN  写 ops/backup.json 失败，既有状态保持不变"
    else
      log "WARN  失败状态合并被拒绝（既有状态保持不变）：$(tail -1 "$AUX/failure-state.log" 2>/dev/null || true)"
    fi
    rm -f "$seg"
    ops_status_write >/dev/null 2>&1 || true
    ops_audit_append backup failure "label=$LABEL stage=$CURRENT_STAGE" "$REMOTE_DIR" || true
  fi
}
trap cleanup EXIT

log "OSS-only 备份开始：name=$NAME work=$WORK aux=$AUX"
log "1/6 pg_dump（单事务快照）"
CURRENT_STAGE="dump"
compose ps postgres >/dev/null 2>&1 || die "postgres 服务未运行"
compose exec -T postgres pg_dump -U guiwei -d guiwei --no-owner --no-privileges -Fc > "$WORK/db.dump"
[ -s "$WORK/db.dump" ] || die "db.dump 为空"
chmod 600 "$WORK/db.dump"

log "2/6 媒体归档"
MEDIA_FILES=0
if [ -d "$ROOT/data/files" ]; then
  tar -czf "$WORK/media.tgz" -C "$ROOT/data" files
  MEDIA_FILES=$(find "$ROOT/data/files" -type f | wc -l | tr -d '[:space:]')
  chmod 600 "$WORK/media.tgz"
else
  log "WARN  媒体目录不存在，归档空包"
  tar -czf "$WORK/media.tgz" -T /dev/null
fi

CURRENT_STAGE="baseline"
log "3/6 数据库计数与版本元数据"
# ops 2.0 只支持当前生产 schema（Clay 硬切后）；不再维护 assembly 兼容分支。
db_table_exists guiwei clay_models || die "当前库不是 Clay schema（clay_models 缺失）；ops 2.0 不支持旧 schema"
count_query() { compose exec -T postgres psql -U guiwei -d guiwei -tAc "$1" 2>/dev/null | tr -d '[:space:]'; }
DB_SIZE_BYTES=$(count_query "select pg_database_size(current_database());")
TABLE_COUNT=$(count_query "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE';")
BASELINE_SQL=$(python3 "$SCRIPT_DIR/backup-baseline.py" --print-query) \
  || die "无法生成备份基线查询（检查 backup-baseline.py）"
if ! COUNTS_ROW=$(compose exec -T postgres psql -U guiwei -d guiwei -tAc "$BASELINE_SQL" \
    2>"$AUX/baseline-query.err" | tr -d '[:space:]'); then
  die "无法读取备份基线计数：$(tail -1 "$AUX/baseline-query.err" 2>/dev/null || echo 未知错误)"
fi
[ -n "$COUNTS_ROW" ] || die "无法读取备份基线计数：$(tail -1 "$AUX/baseline-query.err" 2>/dev/null || echo 空结果)"
# 判定规则与 metadata 常量集中在 backup-baseline.py：空库/半初始化 seed 拒绝，
# fresh-minimal 基线放行并标注；不接受环境变量或手工开关绕过。
if ! python3 "$SCRIPT_DIR/backup-baseline.py" --counts "$COUNTS_ROW" \
    --json-out "$AUX/baseline.json" --metadata-out "$AUX/baseline.env" \
    2>"$AUX/baseline.log"; then
  die "备份基线校验失败：$(tail -1 "$AUX/baseline.log" 2>/dev/null || echo 未知原因)"
fi
while IFS= read -r line; do log "      $line"; done < "$AUX/baseline.log"
BASELINE=$(python3 - "$AUX/baseline.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8'))['baseline'])
PY
)
BASELINE_WARNING=$(python3 - "$AUX/baseline.json" <<'PY'
import json, sys
print(json.load(open(sys.argv[1], encoding='utf-8')).get('warning') or '')
PY
)
PG_VERSION=$(compose exec -T postgres psql -U guiwei -d guiwei -tAc "select version();" | head -1 | tr -d '\r')
DEPLOY_SHA=$(cat "$APP/.deploy-sha" 2>/dev/null | head -1 || echo unknown)
IMAGE_TAG=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG); IMAGE_TAG=${IMAGE_TAG:-unknown}

cat > "$WORK/metadata.env" <<EOF
created_at_utc=$STAMP
label=$LABEL
host=$(hostname)
deploy_sha=$DEPLOY_SHA
image_tag=$IMAGE_TAG
db_size_bytes=$DB_SIZE_BYTES
table_count=$TABLE_COUNT
media_file_count=$MEDIA_FILES
pg_version=$PG_VERSION
EOF
cat "$AUX/baseline.env" >> "$WORK/metadata.env"
chmod 600 "$WORK/metadata.env"

CURRENT_STAGE="manifest"
log "4/6 manifest 与校验和"
python3 - "$WORK" "$STAMP" "$LABEL" "$REMOTE_DIR" "$DEPLOY_SHA" "$IMAGE_TAG" "$AUX/baseline.json" <<'PY'
import hashlib, json, os, sys
work, stamp, label, remote, deploy_sha, image_tag, baseline_path = sys.argv[1:8]
with open(baseline_path, encoding='utf-8') as handle:
    baseline = json.load(handle)
files = []
for name in ('db.dump', 'media.tgz', 'metadata.env'):
    path = os.path.join(work, name)
    sha = hashlib.sha256()
    md5 = hashlib.md5()
    size = 0
    with open(path, 'rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            sha.update(chunk)
            md5.update(chunk)
            size += len(chunk)
    files.append({'name': name, 'size': size, 'sha256': sha.hexdigest(), 'md5': md5.hexdigest()})
meta = {'schemaVersion': 2, 'stamp': stamp, 'label': label, 'createdAt': stamp,
        'remoteDir': remote, 'deploySha': deploy_sha, 'imageTag': image_tag,
        'baseline': baseline.get('baseline'), 'baselineWarning': baseline.get('warning'),
        'database': baseline.get('counts'), 'files': files}
with open(os.path.join(work, 'manifest.json'), 'w', encoding='utf-8') as fh:
    json.dump(meta, fh, ensure_ascii=False, indent=2, sort_keys=True)
PY
( cd "$WORK" && sha256sum db.dump media.tgz metadata.env manifest.json > SHA256SUMS )
chmod 600 "$WORK/manifest.json" "$WORK/SHA256SUMS"

CURRENT_STAGE="upload"
log "5/6 上传 OSS 并远端逐文件校验"
# 上传载荷契约：WORK 只允许固定 5 个对象。日志/基线判定件/对象清单在 AUX；若误写入 WORK，
# 会被整体上传并进入 backup.json.objects，后续 verify 会把“已上传的自身文件”当成远端对象，
# 产生幻影对象或远端多余对象告警。
PAYLOAD_FILES=(db.dump media.tgz metadata.env manifest.json SHA256SUMS)
for payload in "${PAYLOAD_FILES[@]}"; do
  [ -f "$WORK/$payload" ] || die "备份载荷缺少对象：$payload"
done
PAYLOAD_COUNT=$(find "$WORK" -mindepth 1 -maxdepth 1 | wc -l | tr -d '[:space:]')
[ "$PAYLOAD_COUNT" -eq "${#PAYLOAD_FILES[@]}" ] \
  || die "备份载荷目录包含非预期文件或目录（期望 ${#PAYLOAD_FILES[@]} 个对象，实际 ${PAYLOAD_COUNT} 个）：$WORK"
oss_upload_dir "$WORK" "$REMOTE_DIR"
oss_verify_remote "$WORK" "$REMOTE_DIR"
DB_SHA=$(awk '$2=="db.dump"{print $1}' "$WORK/SHA256SUMS")
DB_BYTES=$(stat -c %s "$WORK/db.dump")
MEDIA_BYTES=$(stat -c %s "$WORK/media.tgz")
OSS_OBJECTS=$OSS_VERIFY_OBJECTS
OSS_BYTES=$OSS_VERIFY_BYTES
# 远端对象清单（供 ops verify 免解冻对账）：逐一 stat 记录 size/etag；清单写到 AUX，
# 不随上传，也不把自己列入对象集合。
OBJ_TMP="$AUX/objects.tsv"
oss_record_remote_objects "$WORK" "$REMOTE_DIR" "$OBJ_TMP"

CURRENT_STAGE="prune"
log "6/6 远端保留清理与状态写入"
if [ "$NO_PRUNE" -eq 0 ]; then
  oss_prune_remote || log "WARN  远端保留清理失败（下次备份重试）"
fi
CURRENT_STAGE="state"
SEG_FILE=$(mktemp "$AUX/segment.XXXXXX")
# 成功合并只更新 lastBackup/retention/objects，保留既有 lastVerify/lastDrill；
# 失败路径由 cleanup 走 backup-state.py 的 backup-failure，不覆盖成功字段。
if ! python3 "$SCRIPT_DIR/backup-state.py" backup-success \
    --state "$OPS_DIR/backup.json" --now "$NOW_ISO" --label "$LABEL" \
    --remote-dir "$REMOTE_DIR" --db-sha "$DB_SHA" --db-bytes "$DB_BYTES" \
    --media-files "$MEDIA_FILES" --media-bytes "$MEDIA_BYTES" \
    --oss-objects "$OSS_OBJECTS" --oss-bytes "$OSS_BYTES" \
    --retain-days "$OSS_RETAIN_DAYS" --baseline "$BASELINE" \
    --baseline-warning "$BASELINE_WARNING" --objects-file "$OBJ_TMP" \
    > "$SEG_FILE" 2>"$AUX/state.log"; then
  die "写备份成功状态失败：$(tail -1 "$AUX/state.log" 2>/dev/null || echo 未知原因)"
fi
ops_segment_set backup < "$SEG_FILE"
rm -f "$SEG_FILE"
ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
RC_OK=1
log "备份完成：remote=$REMOTE_DIR db=${DB_BYTES}B media=${MEDIA_BYTES}B objects=$OSS_OBJECTS bytes=$OSS_BYTES baseline=$BASELINE"
ops_audit_append backup success "label=$LABEL db=${DB_BYTES}B media=${MEDIA_BYTES}B objects=$OSS_OBJECTS bytes=$OSS_BYTES baseline=$BASELINE" "$REMOTE_DIR" || true
echo "OPS_BACKUP_OK=$REMOTE_DIR"
echo "OPS_BACKUP_DB_SHA256=$DB_SHA"
echo "OPS_BACKUP_BASELINE=$BASELINE"
