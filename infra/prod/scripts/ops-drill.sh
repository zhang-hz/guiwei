#!/usr/bin/env bash
# 恢复演练（CLI-only）：从 OSS 解冻下载，或用 dev 隔离本地归档启动一次性 PostgreSQL 恢复。
#
# OSS 路径：解冻最新/指定备份 → 下载 → SHA256SUMS → 隔离库恢复与计数对账。
# 本地路径：校验 `backups-local/<id>/` → 一次性 PostgreSQL（同镜像、独立容器/卷/网络）
# 恢复 → 迁移版本、关键表计数与媒体数量对账 → 清理隔离资源。
#
# 用法：ops drill [--latest | --backup-id <id>] [--yes] [--keep] [--timeout 900]
# 说明：只读备份来源、不触碰 live 数据库；结果写 ops/backup.json（OSS）或
# `ops/backup-local.json`（dev）的 lastDrill；失败不刷新成功记录。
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

REMOTE_NAME=""
YES=0
KEEP=0
TIMEOUT=900
while [ "$#" -gt 0 ]; do
  case "$1" in
    --latest) REMOTE_NAME=""; shift ;;
    --version|--backup-id) REMOTE_NAME="${2:?}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --keep) KEEP=1; shift ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    -h|--help) echo "用法：ops drill [--latest|--backup-id N] [--yes] [--keep] [--timeout 900]"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done


[ "$YES" -eq 1 ] || die "恢复演练需显式 --yes（CLI-only）"
case "$TIMEOUT" in ''|*[!0-9]*) die "--timeout 必须是非负整数" ;; esac

# 未启用 OSS 的环境：对隔离本地归档执行一次性 PostgreSQL 恢复演练。
if [ "$OPS_ENV_OSS_ENABLED" != "1" ]; then
  if [ -n "$REMOTE_NAME" ]; then
    ARCHIVE=$(local_archive_find "$REMOTE_NAME") || die_prereq "本地归档不存在：$REMOTE_NAME"
  else
    ARCHIVE=$(local_archive_find) || die_prereq "本地没有可用于演练的归档（先执行 ops backup）"
  fi
  ARCHIVE_ID=$(basename "$ARCHIVE")
  START_TS=$(date +%s)
  log "开始本地归档恢复演练：$ARCHIVE → 一次性 PostgreSQL（不回写 live 数据库）"
  RESTORE_ARGS=(--archive "$ARCHIVE" --mode drill --yes --timeout "$TIMEOUT")
  [ "$KEEP" -eq 1 ] && RESTORE_ARGS+=(--keep)
  set +e
  RESTORE_OUT=$(bash "$SCRIPT_DIR/local-archive-restore.sh" "${RESTORE_ARGS[@]}" 2>&1)
  RESTORE_RC=$?
  set -e
  printf '%s\n' "$RESTORE_OUT" | while IFS= read -r line; do log "      $line"; done
  [ "$RESTORE_RC" -eq 0 ] || die "本地归档隔离恢复失败（rc=$RESTORE_RC）"

  RTO_SECONDS=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RTO_SECONDS=//p' | tail -1)
  RESTORE_SECONDS=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RESTORE_SECONDS=//p' | tail -1)
  CLEANUP=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_CLEANUP=//p' | tail -1)
  COUNTS_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_COUNTS //p' | tail -1)
  RUN_ID=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RUN_ID=//p' | tail -1)
  RECONCILE_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^LOCAL_RESTORE_RECONCILE //p' | tail -1)
  TOTAL=$(( $(date +%s) - START_TS ))
  NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  RPO_SECONDS=$(python3 - "$(local_archive_meta "$ARCHIVE" created_at_utc)" "$(date -u +%s)" <<'PY'
import sys
from datetime import datetime, timezone
stamp, now = sys.argv[1], int(sys.argv[2])
try:
    created = int(datetime.strptime(stamp, '%Y%m%dT%H%M%SZ').replace(tzinfo=timezone.utc).timestamp())
    print(max(0, now - created))
except Exception:
    print(0)
PY
)
  SEG_TMP=$(mktemp)
  python3 - "$OPS_DIR/backup-local.json" "$SEG_TMP" "$NOW" "$RTO_SECONDS" "$RESTORE_SECONDS" \
    "$COUNTS_LINE" "$ARCHIVE_ID" "$RUN_ID" "$CLEANUP" "$RPO_SECONDS" "$TOTAL" "$RECONCILE_LINE" <<'PY'
import json, sys
(path, out, now, rto, restore_seconds, counts_line, archive_id, run_id, cleanup, rpo, total, reconcile_line) = sys.argv[1:13]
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
seg['lastDrill'] = {
    'at': now,
    'status': 'ok',
    'backupId': archive_id,
    'runId': run_id or None,
    'rtoSeconds': int(rto or 0),
    'restoreSeconds': int(restore_seconds or 0),
    'rpoSeconds': int(rpo or 0),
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
  log "RESULT PASS  本地演练：backup=$ARCHIVE_ID run=$RUN_ID restore=${RESTORE_SECONDS}s rto=${RTO_SECONDS}s rpo=${RPO_SECONDS}s cleanup=$CLEANUP total=${TOTAL}s"
  echo "OPS_DRILL_OK=local:$ARCHIVE_ID"
  echo "OPS_DRILL_RUN_ID=$RUN_ID"
  echo "OPS_DRILL_RTO_SECONDS=$RTO_SECONDS"
  echo "OPS_DRILL_RPO_SECONDS=$RPO_SECONDS"
  echo "OPS_DRILL_CLEANUP=$CLEANUP"
  echo "OPS_DRILL_RECONCILE=${RECONCILE_LINE:-none}"
  exit 0
fi

oss_load_config || die "OSS 未配置或不可用"

if [ -z "$REMOTE_NAME" ]; then
  REMOTE_NAME=$(oss_latest_remote_dir) || die "OSS 上没有可用备份目录"
fi
oss_valid_dir_name "$REMOTE_NAME" || die "远端目录名不合法：$REMOTE_NAME"
REMOTE_URI="$OSS_BACKUP_URI/$REMOTE_NAME"
WORK=$(mktemp -d "${BACKUP_WORK_ROOT%/}/guiwei-drill.XXXXXX")
cleanup() { if [ "$KEEP" -eq 0 ]; then rm -rf "$WORK"; else log "保留下载目录：$WORK"; fi; }
trap cleanup EXIT
START_TS=$(date +%s)
log "开始 OSS 恢复演练：$REMOTE_URI → $WORK"

oss_restore_and_wait "$REMOTE_URI" "$TIMEOUT" || die "OSS 解冻失败"
THAW_SECONDS=$OSS_THAW_SECONDS
DL_START=$(date +%s)
oss_download_dir "$REMOTE_URI" "$WORK" || die "OSS 下载失败"
DOWNLOAD_SECONDS=$(( $(date +%s) - DL_START ))
require_file "$WORK/db.dump"
if ( cd "$WORK" && sha256sum -c SHA256SUMS >/tmp/guiwei-drill-sha.log 2>&1 ); then
  log "PASS  下载物 SHA256SUMS 校验通过"
else
  tail -5 /tmp/guiwei-drill-sha.log || true
  die "下载物 SHA256SUMS 校验失败"
fi

RESTORE_ARGS=(--backup "$WORK" --yes)
[ "$KEEP" -eq 1 ] && RESTORE_ARGS+=(--keep)
set +e
RESTORE_OUT=$(bash "$SCRIPT_DIR/restore-check.sh" "${RESTORE_ARGS[@]}" 2>&1)
RESTORE_RC=$?
set -e
printf '%s\n' "$RESTORE_OUT" | while IFS= read -r line; do log "      $line"; done
[ "$RESTORE_RC" -eq 0 ] || die "restore-check 失败（rc=$RESTORE_RC）"
RESTORE_RTO=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/.*RTO_SECONDS=\([0-9][0-9]*\).*/\1/p' | tail -1)
RESTORE_RTO=${RESTORE_RTO:-0}
COUNTS_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^RESTORE_COUNTS //p' | tail -1)
RECONCILE_LINE=$(printf '%s\n' "$RESTORE_OUT" | sed -n 's/^RESTORE_RECONCILE //p' | tail -1)
TOTAL=$(( $(date +%s) - START_TS ))
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)

SEG_TMP=$(mktemp)
python3 - "$OPS_DIR/backup.json" "$SEG_TMP" "$NOW" "$RESTORE_RTO" "$THAW_SECONDS" "$COUNTS_LINE" "$REMOTE_NAME" "$RECONCILE_LINE" <<'PY'
import json, sys
seg_path, out, now, rto, thaw, counts_line, remote_name, reconcile_line = sys.argv[1:9]
def parse_reconcile(line):
    fields = {}
    for token in (line or '').split():
        if '=' in token:
            key, value = token.split('=', 1)
            fields[key] = int(value) if value.isdigit() else value
    return fields
try:
    seg = json.load(open(seg_path, encoding='utf-8'))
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
seg['lastDrill'] = {
    'at': now,
    'status': 'ok',
    'rtoSeconds': int(rto or 0),
    'thawSeconds': int(thaw or 0),
    'counts': counts,
    'reconcile': parse_reconcile(reconcile_line),
    'remoteDir': remote_name,
    'message': None,
}
json.dump(seg, open(out, 'w', encoding='utf-8'), ensure_ascii=False)
PY
ops_segment_set backup < "$SEG_TMP"
rm -f "$SEG_TMP"
ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
log "RESULT PASS  OSS 演练：backup=$REMOTE_NAME thaw=${THAW_SECONDS}s download=${DOWNLOAD_SECONDS}s restore=${RESTORE_RTO}s total=${TOTAL}s"
echo "OPS_DRILL_OK=$REMOTE_URI"
echo "OPS_DRILL_THAW_SECONDS=$THAW_SECONDS"
echo "OPS_DRILL_RTO_SECONDS=$TOTAL"
echo "OPS_DRILL_RECONCILE=${RECONCILE_LINE:-none}"
