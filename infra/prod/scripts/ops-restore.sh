#!/usr/bin/env bash
# 恢复入口（CLI-only）：OSS 环境解冻/下载/校验后恢复；dev 用隔离本地归档做隔离预演。
#
# 用法：
#   ops restore --from-oss [--date latest|<目录名>] --target isolated --yes
#   ops restore --from-oss [--date ...] --target production --allow-production --yes [--release-tag <tag>]
#   ops restore --from-local [--date latest|<归档名>] --target isolated --yes          # 仅 dev
# 约束：dev 只允许 `--from-local --target isolated`，拒绝覆盖 live 数据库；生产恢复前强制先做
# 一次 OSS 备份；生产库/媒体覆盖不可自动回滚，需保留回滚说明。
# 生产恢复的维护态：恢复前 pause（写入 ops/maintenance.json）、成功后 resolved；失败保持
# paused 并在维护态记录 lastError。应用启动 tag 取自备份 metadata.env 的 image_tag（要求
# backup schema 与该镜像迁移最新版本一致），可用 --release-tag 显式覆盖；不默认使用
# deploy.env 当前 tag，避免“新镜像启动旧 schema”的失败恢复边界。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_oss.sh
source "$SCRIPT_DIR/_oss.sh"
# shellcheck source=_local-archive.sh
source "$SCRIPT_DIR/_local-archive.sh"
needs_root
mkdir -p "$OPS_DIR"

FROM_OSS=0
FROM_LOCAL=0
REMOTE_NAME=""
TARGET=""
YES=0
ALLOW=0
TIMEOUT=900
RELEASE_TAG=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --from-oss) FROM_OSS=1; shift ;;
    --from-local) FROM_LOCAL=1; shift ;;
    --date) REMOTE_NAME="${2:?}"; [ "$REMOTE_NAME" = "latest" ] && REMOTE_NAME=""; shift 2 ;;
    --target) TARGET="${2:?}"; shift 2 ;;
    --release-tag) RELEASE_TAG="${2:?}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --allow-production) ALLOW=1; shift ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,15p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
[ "$FROM_OSS" -eq 1 ] || [ "$FROM_LOCAL" -eq 1 ] || die "必须指定 --from-oss 或 --from-local"
[ "$YES" -eq 1 ] || die "恢复需显式 --yes"
case "$TARGET" in isolated|production) : ;; *) die "--target 必须是 isolated 或 production" ;; esac
if [ "$TARGET" = "production" ] && [ "$ALLOW" -ne 1 ]; then
  die "生产恢复需 --allow-production（且需 Lead 确认）"
fi
if [ -n "$RELEASE_TAG" ]; then
  [ "$TARGET" = "production" ] || die_usage "--release-tag 仅用于 --target production"
  case "$RELEASE_TAG" in
    [!A-Za-z0-9]*|*[!A-Za-z0-9._-]*) die_usage "--release-tag 只允许字母/数字/._-，且以字母或数字开头：$RELEASE_TAG" ;;
  esac
fi

if [ "$OPS_ENV_OSS_ENABLED" != "1" ]; then
  # dev：默认拒绝覆盖 live；只允许从隔离本地归档恢复到一次性实例。
  [ "$TARGET" = "isolated" ] || die_env "dev 环境禁止覆盖 live/生产数据库（仅支持 --target isolated 预演）"
  [ "$FROM_LOCAL" -eq 1 ] || die_prereq "dev 未启用 OSS：请使用 --from-local 恢复隔离本地归档"
  if [ -n "$REMOTE_NAME" ]; then
    ARCHIVE=$(local_archive_find "$REMOTE_NAME") || die_prereq "本地归档不存在：$REMOTE_NAME"
  else
    ARCHIVE=$(local_archive_find) || die_prereq "本地没有可用于恢复的归档（先执行 ops backup）"
  fi
  ARCHIVE_ID=$(basename "$ARCHIVE")
  START_TS=$(date +%s)
  log "隔离恢复预演：$ARCHIVE → 一次性 PostgreSQL；live 数据库与媒体不改动"
  set +e
  RESTORE_OUT=$(bash "$SCRIPT_DIR/local-archive-restore.sh" --archive "$ARCHIVE" --mode restore \
    --yes --timeout "$TIMEOUT" 2>&1)
  RESTORE_RC=$?
  set -e
  printf '%s\n' "$RESTORE_OUT" | while IFS= read -r line; do log "      $line"; done
  [ "$RESTORE_RC" -eq 0 ] || die "隔离恢复预演失败（rc=$RESTORE_RC）"
  RTO_SECONDS=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RTO_SECONDS=//p' | tail -1)
  RESTORE_SECONDS=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RESTORE_SECONDS=//p' | tail -1)
  CLEANUP=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_CLEANUP=//p' | tail -1)
  COUNTS_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_COUNTS //p' | tail -1)
  RUN_ID=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RUN_ID=//p' | tail -1)
  RECONCILE_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RECONCILE //p' | tail -1)
  TOTAL=$(( $(date +%s) - START_TS ))
  NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  SEG_TMP=$(mktemp)
  python3 - "$OPS_DIR/backup-local.json" "$SEG_TMP" "$NOW" "$RTO_SECONDS" "$RESTORE_SECONDS" \
    "$COUNTS_LINE" "$ARCHIVE_ID" "$RUN_ID" "$CLEANUP" "$TOTAL" "$RECONCILE_LINE" <<'PY'
import json, sys
(path, out, now, rto, restore_seconds, counts_line, archive_id, run_id, cleanup, total, reconcile_line) = sys.argv[1:12]
def parse_reconcile(line):
    fields = {}
    for token in (line or '').split():
        if '=' in token:
            key, value = token.split('=', 1)
            fields[key] = int(value) if value.isdigit() else value
    return fields
try:
    seg = json.load(open(path, encoding='utf-8'))
except Exception:
    seg = {}
counts = {}
for pair in (counts_line or '').split():
    if '=' in pair:
        key, value = pair.split('=', 1)
        try:
            counts[key] = int(value)
        except ValueError:
            continue
seg.setdefault('authority', 'local-archive-deviation')
seg['lastRestore'] = {
    'at': now,
    'status': 'ok',
    'target': 'isolated',
    'backupId': archive_id,
    'runId': run_id or None,
    'rtoSeconds': int(rto or 0),
    'restoreSeconds': int(restore_seconds or 0),
    'cleanup': cleanup or 'unknown',
    'counts': counts,
    'reconcile': parse_reconcile(reconcile_line),
    'authority': 'local-archive-deviation',
    'message': None,
}
json.dump(seg, open(out, 'w', encoding='utf-8'), ensure_ascii=False)
PY
  ops_segment_set backup-local < "$SEG_TMP"
  rm -f "$SEG_TMP"
  ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
  log "RESULT PASS  隔离恢复预演：backup=$ARCHIVE_ID run=$RUN_ID restore=${RESTORE_SECONDS}s rto=${RTO_SECONDS}s cleanup=$CLEANUP（live 数据库未改动）"
  echo "OPS_RESTORE_OK=local:$ARCHIVE_ID target=isolated"
  echo "OPS_RESTORE_RUN_ID=$RUN_ID"
  echo "OPS_RESTORE_RTO_SECONDS=$RTO_SECONDS"
  echo "OPS_RESTORE_CLEANUP=$CLEANUP"
  echo "OPS_RESTORE_RECONCILE=${RECONCILE_LINE:-none}"
  exit 0
fi

[ "$FROM_OSS" -eq 1 ] || die_env "OSS 环境只允许 --from-oss；隔离本地归档不适用于生产"
oss_load_config || die "OSS 未配置或不可用"

if [ -z "$REMOTE_NAME" ]; then
  REMOTE_NAME=$(oss_latest_remote_dir) || die "OSS 上没有可用备份目录"
fi
oss_valid_dir_name "$REMOTE_NAME" || die "远端目录名不合法：$REMOTE_NAME"
REMOTE_URI="$OSS_BACKUP_URI/$REMOTE_NAME"
WORK=$(mktemp -d "${BACKUP_WORK_ROOT%/}/guiwei-restore.XXXXXX")
KEEP_WORK=0
cleanup() {
  ops_lock_release_extra 2>/dev/null || true
  ops_lock_release 2>/dev/null || true
  if [ "$KEEP_WORK" -eq 0 ]; then rm -rf "$WORK"; else log "保留下载目录：$WORK"; fi
}
trap cleanup EXIT
log "从 OSS 恢复：$REMOTE_URI → target=$TARGET"
oss_restore_and_wait "$REMOTE_URI" "$TIMEOUT" || die "OSS 解冻失败"
oss_download_dir "$REMOTE_URI" "$WORK" || die "OSS 下载失败"
require_file "$WORK/db.dump"
( cd "$WORK" && sha256sum -c SHA256SUMS ) || die "SHA256SUMS 校验失败"

if [ "$TARGET" = "isolated" ]; then
  set +e
  RESTORE_OUT=$(bash "$SCRIPT_DIR/restore-check.sh" --backup "$WORK" --yes 2>&1)
  RESTORE_RC=$?
  set -e
  printf '%s\n' "$RESTORE_OUT" | tail -30
  [ "$RESTORE_RC" -eq 0 ] || die "隔离恢复失败（rc=$RESTORE_RC）"
  RECONCILE_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^RESTORE_RECONCILE //p' | tail -1)
  log "RESULT PASS  隔离恢复完成（来源 $REMOTE_URI）；生产库未改动"
  echo "OPS_RESTORE_OK=$REMOTE_URI target=isolated"
  echo "OPS_RESTORE_RECONCILE=${RECONCILE_LINE:-none}"
  exit 0
fi

# 生产恢复：目标 release/tag 预检 → 安全点备份 → 维护态停写 → 恢复 DB/媒体 →
# 按备份对应 release 启动 → 健康 → 清理维护态。失败保持暂停并记录明确状态。
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
RESTORE_RUN_ID="restore-$STAMP"
export OPS_RUN_ID="$RESTORE_RUN_ID"
MAINT_LOG="$WORK/maintenance.log"
PAUSED=0
TARGET_TAG=""
TAG_SOURCE=""
require_file "$ENV_FILE"

# 更新 deploy.env 的镜像 tag；保留文件模式/属主，后续 maintenance resume/status 读取同一值。
set_image_tag() {
  local new_tag="$1" tmp mode
  tmp="$ENV_FILE.tmp.$$"
  mode=$(stat -c %a "$ENV_FILE")
  sed "s/^GUIWEI_IMAGE_TAG=.*/GUIWEI_IMAGE_TAG=$new_tag/" "$ENV_FILE" > "$tmp"
  chmod "$mode" "$tmp"
  chown --reference="$ENV_FILE" "$tmp" 2>/dev/null || true
  mv -f "$tmp" "$ENV_FILE"
}

restore_fail() {
  local reason="$1"
  KEEP_WORK=1
  log "ERROR $reason；保持维护态（api/worker 停写），不自动重试、不切换其它备份"
  if [ "$PAUSED" -eq 1 ]; then
    OPS_RUN_ID="$RESTORE_RUN_ID" bash "$SCRIPT_DIR/maintenance.sh" pause --internal \
      --reason restore --error "$reason" >> "$MAINT_LOG" 2>&1 || true
    ops_audit_append restore failure "$reason" "$REMOTE_URI" || true
  else
    ops_audit_append restore failure "$reason（未进入维护态）" "$REMOTE_URI" || true
  fi
  log "恢复路径：ops maintenance status / ops doctor；修复后重新执行 ops restore，或按 production-runbook 前向部署兼容 release"
  echo "OPS_RESTORE_FAIL=$REMOTE_URI target=production tag=${TARGET_TAG:-unknown}"
  exit "$OPS_EXIT_FAIL"
}

# 1) 目标 release 预检：优先使用备份 metadata 的 image_tag；显式 --release-tag 优先。
#    只有镜像完整且迁移最新版本等于备份 schema 时才允许作为启动 release，避免用新镜像
#    启动旧 schema 或在缺镜像时静默回落到 deploy.env。
meta_value() { env_value "$WORK/metadata.env" "$1"; }
require_file "$WORK/metadata.env"
BACKUP_SCHEMA=$(meta_value schema_max_version)
[ -n "$BACKUP_SCHEMA" ] || die_prereq "备份 metadata.env 缺少 schema_max_version，无法确定兼容 release"
BACKUP_TAG=$(meta_value image_tag)
CURRENT_TAG=$(env_value "$ENV_FILE" GUIWEI_IMAGE_TAG)
CANDIDATE_TAGS=()
[ -n "$RELEASE_TAG" ] && CANDIDATE_TAGS+=("$RELEASE_TAG")
if [ -n "$BACKUP_TAG" ] && [ "$BACKUP_TAG" != "unknown" ]; then
  CANDIDATE_TAGS+=("$BACKUP_TAG")
fi
[ -n "$CURRENT_TAG" ] && CANDIDATE_TAGS+=("$CURRENT_TAG")
[ "${#CANDIDATE_TAGS[@]}" -gt 0 ] || die_prereq "无法确定恢复后启动的 release（备份无 image_tag、deploy.env 无 tag）"
for candidate in "${CANDIDATE_TAGS[@]}"; do
  tag_ok=1
  for svc in api worker renderer; do
    docker image inspect "guiwei/$svc:$candidate" >/dev/null 2>&1 || tag_ok=0
  done
  if [ "$tag_ok" -ne 1 ]; then
    log "WARN  候选 release $candidate 的 api/worker/renderer 镜像不完整，跳过"
    [ "$candidate" = "$RELEASE_TAG" ] && die_prereq "显式 --release-tag $RELEASE_TAG 的镜像不完整"
    continue
  fi
  image_latest=$(ops_image_migration_latest "guiwei/api:$candidate" 2>/dev/null || true)
  if [ "$image_latest" != "$BACKUP_SCHEMA" ]; then
    log "WARN  候选 release $candidate 迁移最新=${image_latest:-unknown} 与备份 schema=$BACKUP_SCHEMA 不一致，跳过"
    [ "$candidate" = "$RELEASE_TAG" ] && die_prereq "显式 --release-tag $RELEASE_TAG 与备份 schema=$BACKUP_SCHEMA 不兼容"
    continue
  fi
  TARGET_TAG="$candidate"
  if [ -n "$RELEASE_TAG" ] && [ "$candidate" = "$RELEASE_TAG" ]; then
    TAG_SOURCE="explicit"
  elif [ -n "$BACKUP_TAG" ] && [ "$candidate" = "$BACKUP_TAG" ]; then
    TAG_SOURCE="backup-metadata"
  else
    TAG_SOURCE="deploy-env-fallback"
  fi
  break
done
[ -n "$TARGET_TAG" ] || die_prereq "没有与备份 schema=$BACKUP_SCHEMA 兼容且镜像完整的 release；请按备份 image_tag 重建/加载镜像后重试"
log "恢复目标 release：$TARGET_TAG（来源 $TAG_SOURCE；backup schema=$BACKUP_SCHEMA）"

# 2) 变更锁与并发拒绝：生产恢复与 deploy/rollback/backup 互斥。
ops_lock_acquire restore
ops_lock_mark "restore.preflight"
CONFLICT_LOCKS=$(ops_change_lock_conflicts restore || true)
if [ -n "$CONFLICT_LOCKS" ]; then
  printf '%s [restore] FAIL  其它变更正在执行，拒绝生产恢复：\n%s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$CONFLICT_LOCKS" >&2
  exit "$OPS_EXIT_ENV"
fi

# 3) 恢复前安全点备份（先备份后停写）。
log "生产恢复前安全备份：ops backup --label pre-restore"
bash "$SCRIPT_DIR/ops-backup.sh" --label pre-restore || restore_fail "恢复前安全备份失败（未进入维护态）"

# 4) 维护态：停 api/worker，保留 postgres/renderer；复用 maintenance.sh 的锁/审计/
#    状态契约（--internal 表示 restore 已持锁）。
OPS_RUN_ID="$RESTORE_RUN_ID" OPS_MAINTENANCE_LOG="$MAINT_LOG" ops_lock_acquire_extra maintenance
if ! OPS_RUN_ID="$RESTORE_RUN_ID" OPS_MAINTENANCE_LOG="$MAINT_LOG" \
  bash "$SCRIPT_DIR/maintenance.sh" pause --internal --reason restore >> "$MAINT_LOG" 2>&1; then
  tail -20 "$MAINT_LOG" >&2 2>/dev/null || true
  restore_fail "进入维护态失败（api/worker 未能确认停写）"
fi
PAUSED=1
if ! container_stopped api || ! container_stopped worker; then
  restore_fail "维护态校验失败（api/worker 仍在运行）"
fi

# 5) 恢复数据库与媒体。
set +e
bash "$SCRIPT_DIR/restore-db.sh" --dump "$WORK" --target-db guiwei --allow-production --yes
RESTORE_RC=$?
set -e
if [ "$RESTORE_RC" -ne 0 ]; then
  restore_fail "数据库恢复失败（restore-db.sh rc=$RESTORE_RC）"
fi

# 媒体恢复：先保留当前目录为回滚点，再解包备份（media.tgz 内为 files/ 前缀）。
if [ -f "$WORK/media.tgz" ]; then
  MEDIA_STAMP=$(date -u +%Y%m%dT%H%M%SZ)
  mkdir -p "$ROOT/data"
  if [ -d "$ROOT/data/files" ]; then
    mv "$ROOT/data/files" "$ROOT/data/files.pre-restore-$MEDIA_STAMP" || restore_fail "保留当前媒体目录失败"
    log "当前媒体目录已保留为 data/files.pre-restore-$MEDIA_STAMP"
  fi
  tar -xzf "$WORK/media.tgz" -C "$ROOT/data" || restore_fail "媒体归档解包失败"
  chmod -R a+rX "$ROOT/data/files" 2>/dev/null || true
  log "媒体恢复完成：$(find "$ROOT/data/files" -type f 2>/dev/null | wc -l) 文件"
else
  log "WARN  备份不含 media.tgz，媒体目录未变更"
fi

# 6) 恢复后核对：数据库版本必须等于备份 metadata；启动 release 已由预检绑定同一版本。
RESTORED_DB=$(ops_current_db_version)
if [ "$RESTORED_DB" != "$BACKUP_SCHEMA" ]; then
  restore_fail "恢复后数据库 schema=$RESTORED_DB 与备份 metadata=$BACKUP_SCHEMA 不一致"
fi
log "恢复后数据库 schema=$RESTORED_DB；启动 release=$TARGET_TAG"

# 6.5) 恢复后只读对账（安装态 sql/reconcile，dev 回退仓库）：生产差异不阻断恢复，
# 记录计数与审计供人工判断、前向修复；执行失败同样只告警，不自动修数据。
RECONCILE_SQL_DIR="${GUIWEI_RECONCILE_SQL_DIR:-$APP/infra/prod/sql/reconcile}"
REPAIR_SQL_DIR="${GUIWEI_REPAIR_SQL_DIR:-$APP/infra/prod/sql/repair}"
if [ ! -d "$RECONCILE_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/reconcile" ]; then
  RECONCILE_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/reconcile"
fi
if [ ! -d "$REPAIR_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/repair" ]; then
  REPAIR_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/repair"
fi
RECONCILE_LINE=""
# fail-closed：控制面安装态必须齐全（13 reconcile + 4 repair）。缺文件说明控制面不完整，
# 恢复后的对账证据不可信，按部署完整性失败处理；生产对账差异本身仍只告警不阻断（见下）。
if ! ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"; then
  restore_fail "恢复后对账 SQL 不完整（期望 13 reconcile + 4 repair）：$OPS_LABEL_SQL_PROBLEM；请先重新部署控制面"
fi
db_user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '[:space:]' || true)
db_name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '[:space:]' || true)
codes_present=$(compose exec -T postgres psql -X -q -A -t -U "${db_user:-guiwei}" -d "${db_name:-guiwei}" \
  -c "select to_regclass('public.codes') is not null" 2>/dev/null | tr -d '[:space:]' || true)
# 备份创建时刻：宽限型不变量（04 lifecycle）按快照时刻评估，避免旧备份把“快照后自然到期”误判为漂移。
BACKUP_CREATED_RAW=$(meta_value created_at_utc)
RECONCILE_REFERENCE_TIME=""
if [ -n "$BACKUP_CREATED_RAW" ]; then
  RECONCILE_REFERENCE_TIME=$(python3 - "$BACKUP_CREATED_RAW" <<'PY'
import sys
from datetime import datetime, timezone
stamp = sys.argv[1].strip()
for fmt in ('%Y%m%dT%H%M%SZ', '%Y-%m-%dT%H:%M:%SZ'):
    try:
        print(datetime.strptime(stamp, fmt).replace(tzinfo=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'))
        raise SystemExit(0)
    except ValueError:
        continue
raise SystemExit(0)
PY
)
fi
RECONCILE_LIST=()
PRE_0028=0
PRE_0024=0
[ "$codes_present" != "t" ] && PRE_0028=1
case "$BACKUP_SCHEMA" in
  00[01][0-9]|002[0-3]) PRE_0024=1 ;;
esac
for sql_name in "${OPS_LABEL_RECONCILE_SQL_EXPECTED[@]}"; do
  if [ "$PRE_0028" -eq 1 ] && [ "${sql_name#07}" != "$sql_name" ]; then continue; fi
  if [ "$PRE_0024" -eq 1 ] && { [ "$sql_name" = "04_lifecycle.sql" ] || [ "$sql_name" = "05_unique.sql" ]; }; then continue; fi
  RECONCILE_LIST+=("$RECONCILE_SQL_DIR/$sql_name")
done
SKIP_PARTS=()
[ "$PRE_0028" -eq 1 ] && SKIP_PARTS+=("label-domain(pre-0028)")
[ "$PRE_0024" -eq 1 ] && SKIP_PARTS+=("lifecycle-and-unique(pre-0024)")
skip_flag="none"
if [ "${#SKIP_PARTS[@]}" -gt 0 ]; then
  skip_flag=$(printf '%s;' "${SKIP_PARTS[@]}")
  skip_flag=${skip_flag%;}
fi
if [ "${#RECONCILE_LIST[@]}" -eq 0 ]; then
  # 空列表守卫：禁止 cat 空数组（会读 stdin 挂起）或把 files=0/diffs=0 记为通过。
  log "WARN  恢复后对账列表为空（SQL 目录完整但无可执行文件？）；记录 skipped=no-sql"
  RECONCILE_LINE="files=0 diffs=unknown skipped=no-sql"
elif reconcile_output=$(cat "${RECONCILE_LIST[@]}" \
    | PGOPTIONS='-c statement_timeout=30000 -c lock_timeout=5000' \
      compose exec -T postgres psql -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 \
      -c "SET guiwei.reconcile_reference_time = '${RECONCILE_REFERENCE_TIME}'" \
      -U "${db_user:-guiwei}" -d "${db_name:-guiwei}" -f - \
      2>"$WORK/restore-reconcile.log"); then
  if [ -n "$reconcile_output" ]; then
    diffs=$(printf '%s\n' "$reconcile_output" | grep -c . || true)
    log "WARN  恢复后对账发现 $diffs 项差异（不阻断恢复；人工判断、前向修复）：$(printf '%s' "$reconcile_output" | tr '\n\t' '  ' | cut -c1-300)"
    ops_audit_append restore success "reconcile_diffs=$diffs skipped=$skip_flag（不阻断恢复，需人工复核）" "$REMOTE_URI" || true
    RECONCILE_LINE="files=${#RECONCILE_LIST[@]} diffs=$diffs skipped=$skip_flag"
  else
    log "恢复后对账通过：${#RECONCILE_LIST[@]} 个文件、0 差异（跳过 $skip_flag；SQL 13+4 齐全）"
    RECONCILE_LINE="files=${#RECONCILE_LIST[@]} diffs=0 skipped=$skip_flag"
  fi
else
  log "WARN  恢复后对账执行失败（不阻断恢复）：$(tail -1 "$WORK/restore-reconcile.log" | cut -c1-200)"
  ops_audit_append restore success "reconcile_failed（不阻断恢复，需人工复核）" "$REMOTE_URI" || true
  RECONCILE_LINE="files=${#RECONCILE_LIST[@]} diffs=unknown skipped=$skip_flag"
fi

# 7) 按目标备份对应 release 启动应用（deploy.env 同步该 tag，后续 maintenance/status 一致）。
set_image_tag "$TARGET_TAG"
if ! compose up -d --no-deps api worker renderer >> "$WORK/replace.log" 2>&1; then
  tail -10 "$WORK/replace.log" >&2 2>/dev/null || true
  restore_fail "按 release $TARGET_TAG 启动 api/worker/renderer 失败"
fi
DEADLINE=$((SECONDS + 240))
API_STATE=""; WORKER_STATE=""; RENDERER_STATE=""
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  API_STATE=$(container_health api); WORKER_STATE=$(container_health worker); RENDERER_STATE=$(container_health renderer)
  [ "$API_STATE" = "healthy" ] && [ "$WORKER_STATE" = "running" ] && [ "$RENDERER_STATE" = "healthy" ] && break
  sleep 3
done
if [ "$API_STATE" != "healthy" ] || [ "$WORKER_STATE" != "running" ] || [ "$RENDERER_STATE" != "healthy" ]; then
  restore_fail "恢复后健康未通过（api=${API_STATE:-unknown} worker=${WORKER_STATE:-unknown} renderer=${RENDERER_STATE:-unknown}）"
fi
HC_RC=0
bash "$SCRIPT_DIR/healthcheck.sh" >> "$WORK/healthcheck.log" 2>&1 || HC_RC=$?
if [ "$HC_RC" -ne 0 ]; then
  log "WARN  healthcheck.sh 返回 $HC_RC（公开入口/磁盘等附加检查不阻断恢复；恢复门禁由容器与 API 回环健康承担）；见 $WORK/healthcheck.log"
fi

# 8) 恢复成功：维护态 resolved，写审计，释放锁。
if ! OPS_RUN_ID="$RESTORE_RUN_ID" bash "$SCRIPT_DIR/maintenance.sh" clear --internal --result restored \
    --db-version "$RESTORED_DB" --image-tag "$TARGET_TAG" >> "$MAINT_LOG" 2>&1; then
  log "ERROR 恢复后清理维护态失败；应用已健康运行，请执行 ops maintenance resume 复核"
  ops_audit_append restore failure "maintenance clear failed after successful restore" "$REMOTE_URI" || true
  echo "OPS_RESTORE_FAIL=$REMOTE_URI target=production tag=$TARGET_TAG reason=maintenance-clear"
  exit "$OPS_EXIT_FAIL"
fi
PAUSED=0
ops_audit_append restore success "backup=$REMOTE_NAME tag=$TARGET_TAG tagSource=$TAG_SOURCE schema=$RESTORED_DB" "$REMOTE_URI" || true
ops_lock_release_extra
ops_lock_release
log "RESULT PASS  生产恢复完成（来源 $REMOTE_URI；release=$TARGET_TAG；媒体回滚点见 data/files.pre-restore-*）"
echo "OPS_RESTORE_OK=$REMOTE_URI target=production tag=$TARGET_TAG"
echo "OPS_RESTORE_DB_VERSION=$RESTORED_DB"
echo "OPS_RESTORE_RECONCILE=${RECONCILE_LINE:-none}"
