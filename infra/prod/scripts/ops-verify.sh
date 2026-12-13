#!/usr/bin/env bash
# 备份校验：OSS 启用环境用远端 listing 与记录对账；dev 校验隔离本地归档的完整性。
#
# OSS 路径：远端 listing 与上次备份记录的逐文件 size/ETag 对账（不解冻、不下载大文件）。
# 本地路径：SHA256SUMS 复算、manifest 结构与大小、`pg_restore --list` 可解析、媒体归档可读。
#
# 用法：ops verify [--backup-id <归档目录名>]
# 结果写 ops/backup.json（OSS）或 ops/backup-local.json（dev）：成功更新 lastVerify 与其中
# lastVerifySuccessAt；失败只追加 lastVerifyFailure，不覆盖既有成功校验状态（backup-state.py）。
# 成功/失败同时刷新 ops/status.json；本地归档校验失败 exit 1，找不到指定/最近归档 exit 4。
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
# 校验只读备份状态并写 ops/backup.json；写入前后都必须保持环境约定的 ops 根目录模式。
ops_ops_dir_mode_enforce

BACKUP_ID=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --backup-id) BACKUP_ID="${2:?}"; shift 2 ;;
    -h|--help) echo "用法：ops verify [--backup-id <归档目录名>]"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done

# 未启用 OSS 的环境校验隔离本地归档；归档不是生产权威存储，manifest 已标注偏差。
if [ "$OPS_ENV_OSS_ENABLED" != "1" ]; then
  START_TS=$(date +%s)
  if [ -n "$BACKUP_ID" ]; then
    ARCHIVE=$(local_archive_find "$BACKUP_ID") || die_prereq "本地归档不存在：$BACKUP_ID"
  else
    ARCHIVE=$(local_archive_find) || die_prereq "本地没有可校验的归档（先执行 ops backup）"
  fi
  ARCHIVE_ID=$(basename "$ARCHIVE")
  VERIFY_LOG=$(mktemp)
  if local_archive_verify "$ARCHIVE" >"$VERIFY_LOG" 2>&1; then
    RC=0
  else
    RC=1
  fi
  OBJECTS=$(python3 - "$ARCHIVE/manifest.json" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    print(len([item for item in (data.get('files') or []) if item.get('name')]))
except Exception:
    print(0)
PY
)
  BYTES=$(du -sb "$ARCHIVE" | awk '{print $1}')
  ELAPSED=$(( $(date +%s) - START_TS ))
  NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  MESSAGE=""
  [ "$RC" -eq 0 ] || MESSAGE=$(tail -5 "$VERIFY_LOG" | tr '\n' ' ' | cut -c1-2000)
  SEG_TMP=$(mktemp)
  # 成功才更新 lastVerify；失败只追加 lastVerifyFailure，保留上一次成功状态（backup-state.py）。
  if [ "$RC" -eq 0 ]; then
    python3 "$SCRIPT_DIR/backup-state.py" verify-success \
      --state "$OPS_DIR/backup-local.json" --now "$NOW" --backup-id "$ARCHIVE_ID" \
      --path "$ARCHIVE" --objects "$OBJECTS" --actual-objects "$OBJECTS" \
      --bytes "$BYTES" --elapsed-seconds "$ELAPSED" --authority local-archive-deviation \
      > "$SEG_TMP" || die "写本地归档校验状态失败（$OPS_DIR/backup-local.json）"
  else
    python3 "$SCRIPT_DIR/backup-state.py" verify-failure \
      --state "$OPS_DIR/backup-local.json" --now "$NOW" --backup-id "$ARCHIVE_ID" \
      --path "$ARCHIVE" --message "${MESSAGE:-本地归档校验失败}" \
      --authority local-archive-deviation > "$SEG_TMP" \
      || die "写本地归档校验失败状态失败（$OPS_DIR/backup-local.json）"
  fi
  ops_segment_set backup-local < "$SEG_TMP"
  rm -f "$SEG_TMP" "$VERIFY_LOG"
  ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
  if [ "$RC" -eq 0 ]; then
    log "RESULT PASS  本地归档校验通过（$ARCHIVE，objects=$OBJECTS bytes=$BYTES，${ELAPSED}s）"
    echo "OPS_VERIFY_OK=local:$ARCHIVE_ID"
    exit 0
  fi
  log "RESULT FAIL  本地归档校验失败（$ARCHIVE）"
  [ -n "$MESSAGE" ] && log "      $MESSAGE"
  echo "OPS_VERIFY_FAIL=local:$ARCHIVE_ID"
  exit 1
fi

[ -n "$BACKUP_ID" ] && die_prereq "OSS 环境暂不提供指定 backup-id 的远端校验；请省略 --backup-id 校验最近备份"
oss_load_config || die "OSS 未配置或不可用"

SEG="$OPS_DIR/backup.json"
require_file "$SEG"
REMOTE_DIR=$(python3 -c "import json,sys;d=json.load(open(sys.argv[1]));print((d.get('lastBackup') or {}).get('remoteDir') or '')" "$SEG")
[ -n "$REMOTE_DIR" ] || die "backup.json 缺少 remoteDir，无法校验"
NAME="${REMOTE_DIR##*/}"
oss_valid_dir_name "$NAME" || die "远端目录名不合法：$NAME"

TMP=$(mktemp -d /tmp/guiwei-verify.XXXXXX)
trap 'rm -rf "$TMP"' EXIT
if ! oss_cmd ls -r "$REMOTE_DIR/" > "$TMP/remote.ls" 2> "$TMP/remote.err"; then
  # 列举失败也是一次校验失败：记录到 lastVerifyFailure，不动上一次成功校验。
  SEG_TMP=$(mktemp)
  python3 "$SCRIPT_DIR/backup-state.py" verify-failure --state "$SEG" \
    --now "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --remote-dir "$REMOTE_DIR" \
    --message "远端备份目录不可枚举：$REMOTE_DIR" > "$SEG_TMP" \
    && ops_segment_set backup < "$SEG_TMP" || log "WARN  记录校验失败状态失败（既有状态保持不变）"
  rm -f "$SEG_TMP"
  ops_status_write >/dev/null 2>&1 || true
  log "FAIL  远端备份目录不可枚举：$REMOTE_DIR"
  ops_audit_append verify failure "objects unavailable remote=$REMOTE_DIR" "$REMOTE_DIR" || true
  exit 4
fi

RC=0
# 对账逻辑在 _oss.sh 的 oss_verify_recorded_objects：按 backup.json.objects 与远端 listing
# 比较名称/大小/ETag，并拒绝多余对象；清单必须来自真实上传集合，不能含日志/清单自身。
if oss_verify_recorded_objects "$SEG" "$TMP/remote.ls" "$REMOTE_DIR" "$TMP/result.json"; then
  RC=0
else
  RC=$?
fi

NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
read -r GATE_OBJECTS GATE_ACTUAL < <(python3 - "$TMP/result.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print(int(data.get('objects') or 0), int(data.get('actualObjects') or 0))
PY
)
SEG_TMP=$(mktemp)
# 成功才更新 lastVerify；失败只追加 lastVerifyFailure，保留上一次成功校验与成功时间。
if [ "$RC" -eq 0 ]; then
  python3 "$SCRIPT_DIR/backup-state.py" verify-success --state "$SEG" --now "$NOW" \
    --backup-id "$NAME" --remote-dir "$REMOTE_DIR" --objects "$GATE_OBJECTS" \
    --actual-objects "$GATE_ACTUAL" > "$SEG_TMP" \
    || die "写备份校验状态失败（$SEG）"
else
  VERIFY_MESSAGE=$(python3 - "$TMP/result.json" <<'PY'
import json, sys
print('；'.join(json.load(open(sys.argv[1], encoding='utf-8')).get('problems') or [])[:2000])
PY
)
  python3 "$SCRIPT_DIR/backup-state.py" verify-failure --state "$SEG" --now "$NOW" \
    --remote-dir "$REMOTE_DIR" --message "${VERIFY_MESSAGE:-OSS 备份校验失败}" > "$SEG_TMP" \
    || die "写备份校验失败状态失败（$SEG）"
fi
ops_segment_set backup < "$SEG_TMP"
rm -f "$SEG_TMP"
ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
if [ "$RC" -eq 0 ]; then
  log "RESULT PASS  OSS 备份校验通过（$REMOTE_DIR）"
  ops_audit_append verify success "objects verified remote=$REMOTE_DIR" "$REMOTE_DIR" || true
  echo "OPS_VERIFY_OK=$REMOTE_DIR"
else
  log "RESULT FAIL  OSS 备份校验失败（$REMOTE_DIR）"
  ops_audit_append verify failure "objects mismatch remote=$REMOTE_DIR" "$REMOTE_DIR" || true
  python3 -c "import json,sys;print('；'.join(json.load(open(sys.argv[1],encoding='utf-8')).get('problems') or []))" "$TMP/result.json" 2>/dev/null || true
  echo "OPS_VERIFY_FAIL=$REMOTE_DIR"
  exit 4
fi
