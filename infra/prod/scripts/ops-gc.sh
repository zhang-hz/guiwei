#!/usr/bin/env bash
# 运维清理：站点版本保留清理（site-gc）+ 发布产物保留清理（bundle/镜像）+ dev 隔离归档
# 保留清理 + ops 临时/历史产物清理。
#
# 用法：ops gc [--dry-run] [--bundles] [--images] [--keep N] [--days D]
#               [--previous-grace-hours H]
# 清理范围：site/releases 超限版本（保留策略）、失效 previous-* 链接、中断 .staging-*；
#           --bundles 清理保留窗口外的 release bundle（releases/<id>/）；
#           --images 清理保留窗口外的 guiwei/{api,worker,renderer} release 镜像 tag；
#           dev 超保留份数的隔离本地归档（保护最新、最近成功演练与恢复引用的归档）、
#           失败/中断归档现场（>7 天）；ops 队列 results（>7 天）、logs（>30 天）、
#           备份/演练习题残留（>2 天）、history 裁剪。
# 保护集合（fail-closed）：current、keep 指定的最近 release、current 发布后 previous
# 宽限期内的上一版、宽限期内新产生的产物、未成功部署且未满 days 天的实验/失败产物、
# 任意运行中或 Created 容器引用的镜像、无法证明归属的镜像 tag；清单缺失或无 current
# 时拒绝清理。删除保护只有一个事实源：只读计划输出的 PROTECT 集合 + current；执行器
# 不再维护第二份 previous 宽限判断（宽限期过后 previous 由计划列入删除，与执行一致），
# 计划若把受保护对象列入删除则拒绝该对象并以 partial 退出（fail-closed，不静默删除）。
# `--dry-run` 只输出计划：不删除对象、不写 gc.json/审计/状态（仅持锁需要
# 的 flock 锁文件），可安全用于核对释放量。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_local-archive.sh
source "$SCRIPT_DIR/_local-archive.sh"
needs_root
mkdir -p "$OPS_DIR"

DRY=0
BUNDLES=0
IMAGES=0
KEEP="$OPS_GC_KEEP_RELEASES"
DAYS="$OPS_GC_UNUSED_DAYS"
GRACE_HOURS="$OPS_GC_PREVIOUS_GRACE_HOURS"
SITE_ARGS=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1; shift ;;
    --bundles) BUNDLES=1; shift ;;
    --images) IMAGES=1; shift ;;
    --keep) KEEP="${2:?}"; shift 2 ;;
    --keep=*) KEEP="${1#*=}"; shift ;;
    --days) DAYS="${2:?}"; shift 2 ;;
    --days=*) DAYS="${1#*=}"; shift ;;
    --previous-grace-hours) GRACE_HOURS="${2:?}"; shift 2 ;;
    --previous-grace-hours=*) GRACE_HOURS="${1#*=}"; shift ;;
    --prune-legacy|--legacy-keep)
      SITE_ARGS+=("$1"); if [ "$1" != "--prune-legacy" ]; then SITE_ARGS+=("${2:?}"); shift 2; else shift; fi ;;
    -h|--help) sed -n '2,17p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
case "$KEEP" in (*[!0-9]*|'') die "--keep 必须是非负整数" ;; esac
case "$DAYS" in (*[!0-9]*|'') die "--days 必须是非负整数" ;; esac
case "$GRACE_HOURS" in (*[!0-9]*|'') die "--previous-grace-hours 必须是非负整数" ;; esac
[ "$KEEP" -ge 1 ] || KEEP=1
[ "$DRY" -eq 1 ] && SITE_ARGS+=(--dry-run)

# 变更互斥：gc 自身持 .gc.lock；其它变更（部署/回滚/恢复/备份/演练/维护）进行中时
# 不删除任何对象（避免删掉正在被部署或恢复引用的产物），timer 场景按“跳过”成功退出。
ops_lock_acquire gc
trap 'ops_lock_release' EXIT
CONFLICTS=$(ops_change_lock_conflicts gc || true)
if [ -n "$CONFLICTS" ]; then
  log "SKIP 其它变更正在执行，跳过清理：$(printf '%s' "$CONFLICTS" | tr '\n' ' ')"
  exit 0
fi
[ "$DRY" -eq 1 ] || ops_lock_mark "gc"

TMP=$(mktemp -d /tmp/guiwei-gc.XXXXXX)
trap 'ops_lock_release; rm -rf "$TMP"' EXIT

# ---------------------------------------------------------------------------
# 1. 站点版本保留清理
# ---------------------------------------------------------------------------
log "站点保留清理"
bash "$SCRIPT_DIR/site-gc.sh" "${SITE_ARGS[@]}" || log "WARN  site-gc 返回非 0"

# ---------------------------------------------------------------------------
# 2. dev 隔离归档保留清理（OSS 环境跳过）
# ---------------------------------------------------------------------------
if [ "$OPS_ENV_OSS_ENABLED" != "1" ]; then
  LOCAL_ROOT=$(local_archive_root)
  if [ -d "$LOCAL_ROOT" ]; then
    KEEP_ARCHIVES=$(python3 - "$OPS_DIR/backup-local.json" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    print(int((data.get('retention') or {}).get('keep', 5)))
except Exception:
    print(5)
PY
)
    case "$KEEP_ARCHIVES" in ''|*[!0-9]*) KEEP_ARCHIVES=5 ;; esac
    [ "$KEEP_ARCHIVES" -ge 1 ] || KEEP_ARCHIVES=1
    PROTECTED=$(python3 - "$OPS_DIR/backup-local.json" <<'PY'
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
    mapfile -t ARCHIVES < <(local_archive_list)
    if [ "${#ARCHIVES[@]}" -gt 0 ]; then
      LATEST="${ARCHIVES[0]}"
      log "隔离归档保留策略：keep=$KEEP_ARCHIVES total=${#ARCHIVES[@]} latest=$LATEST"
      index=0
      for archive in "${ARCHIVES[@]}"; do
        index=$((index + 1))
        protected=0
        [ "$archive" = "$LATEST" ] && protected=1
        [ "$index" -le "$KEEP_ARCHIVES" ] && protected=1
        if printf '%s\n' "$PROTECTED" | grep -Fxq "$archive"; then protected=1; fi
        size=$(du -sh "$LOCAL_ROOT/$archive" 2>/dev/null | awk '{print $1}')
        if [ "$protected" -eq 1 ]; then
          log "KEEP   $archive（${size:-unknown}）"
        elif [ "$DRY" -eq 1 ]; then
          log "[dry-run] PRUNE $archive（${size:-unknown}）"
        else
          rm -rf "${LOCAL_ROOT:?}/$archive"
          log "PRUNE  $archive（${size:-unknown}）"
        fi
      done
    else
      log "隔离归档保留策略：无归档"
    fi
    # 失败/中断现场超过 7 天才清理，避免吞掉刚失败排障所需的现场。
    while IFS= read -r stale; do
      [ -n "$stale" ] || continue
      if [ "$DRY" -eq 1 ]; then
        log "[dry-run] 清理失败归档现场：$(basename "$stale")"
      else
        rm -rf "${stale:?}"
        log "清理失败归档现场：$(basename "$stale")"
      fi
    done < <(find "$LOCAL_ROOT" -maxdepth 1 -mindepth 1 -type d \
      \( -name '.failed-*' -o -name '.work-*' \) -mtime +7 2>/dev/null || true)
  else
    log "隔离归档目录不存在：$LOCAL_ROOT"
  fi
fi

# ---------------------------------------------------------------------------
# 3. 运维过程目录清理（队列结果/日志/临时目录/history 裁剪）
# ---------------------------------------------------------------------------
clean_path() {
  local path="$1" label="$2"
  [ -e "$path" ] || return 0
  if [ "$DRY" -eq 1 ]; then
    log "[dry-run] 清理 $label：$path"
  else
    rm -rf "$path"
    log "清理 $label：$path"
  fi
}
# 队列 results 超过 7 天、logs 超过 30 天
while IFS= read -r p; do clean_path "$p" "操作结果"; done < <(find "$QUEUE_DIR/results" -type f -mtime +7 2>/dev/null || true)
while IFS= read -r p; do clean_path "$p" "操作日志"; done < <(find "$QUEUE_DIR/logs" -type f -mtime +30 2>/dev/null || true)
# 备份/演练临时目录超过 2 天（中断残留）
while IFS= read -r p; do clean_path "$p" "临时目录"; done < <(find "${BACKUP_WORK_ROOT%/}" -maxdepth 1 -type d \( -name 'example-backup.*' -o -name 'guiwei-drill.*' -o -name 'guiwei-restore.*' \) -mtime +2 2>/dev/null || true)
# history.jsonl 只保留最近 500 行（dry-run 不写）。
if [ -f "$QUEUE_DIR/history.jsonl" ] && [ "$DRY" -eq 0 ]; then
  tmp=$(mktemp)
  tail -n 500 "$QUEUE_DIR/history.jsonl" > "$tmp"
  mv -f "$tmp" "$QUEUE_DIR/history.jsonl"
  chmod 600 "$QUEUE_DIR/history.jsonl"
fi

# ---------------------------------------------------------------------------
# 4. 发布产物保留清理（bundle 与镜像，按保留计划执行）
# ---------------------------------------------------------------------------
BUNDLES_REMOVED=0
IMAGES_REMOVED=0
RELEASED_BYTES=0
GC_FAILED=0
RESULT=ok
if [ "$BUNDLES" -eq 1 ] || [ "$IMAGES" -eq 1 ]; then
  log "发布产物保留计划：keep=$KEEP days=$DAYS previous_grace=${GRACE_HOURS}h bundles=$BUNDLES images=$IMAGES dry_run=$DRY"
  IMAGES_FILE=""
  IN_USE_FILE=""
  if [ "$IMAGES" -eq 1 ]; then
    if ! docker info >/dev/null 2>&1; then
      die_prereq "镜像清理需要可用的 Docker（docker info 失败）"
    fi
    IMAGES_FILE="$TMP/images.tsv"
    IN_USE_FILE="$TMP/in-use.txt"
    # 显式采集镜像清单与容器引用；gc-plan.py 只读决策，不直连 Docker。
    docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' > "$IMAGES_FILE" 2>/dev/null || die_prereq "列取 Docker 镜像失败"
    docker ps -a --format '{{.Image}}' > "$IN_USE_FILE" 2>/dev/null || die_prereq "列取容器引用镜像失败"
  fi
  PLAN_JSON="$TMP/gc-plan.json"
  PLAN_ARGS=(--releases-dir "$ROOT/releases" --site "$SITE" --history "$DEPLOY_HISTORY"
    --keep "$KEEP" --days "$DAYS" --previous-grace-hours "$GRACE_HOURS")
  [ -n "$IMAGES_FILE" ] && PLAN_ARGS+=(--images-file "$IMAGES_FILE")
  [ -n "$IN_USE_FILE" ] && PLAN_ARGS+=(--in-use-file "$IN_USE_FILE")
  if ! python3 "$SCRIPT_DIR/gc-plan.py" "${PLAN_ARGS[@]}" > "$PLAN_JSON" 2>"$TMP/gc-plan.err"; then
    cat "$TMP/gc-plan.err" >&2 || true
    die "保留计划生成失败：拒绝清理（fail-closed）"
  fi
  python3 - "$PLAN_JSON" > "$TMP/gc-plan.tsv" <<'PY'
import json, sys
plan = json.load(open(sys.argv[1], encoding='utf-8'))
print('META\t%s\t%s' % (plan.get('current') or '', plan.get('previous') or ''))
for item in plan.get('protected') or []:
    print('PROTECT\t%s\t%s' % (item.get('id', ''), item.get('reason', '')))
for item in (plan.get('bundles') or {}).get('keep') or []:
    print('KEEP-BUNDLE\t%s\t%s\t%s' % (item.get('id', ''), item.get('bytes', 0), item.get('reason', '')))
for item in (plan.get('bundles') or {}).get('remove') or []:
    print('REMOVE-BUNDLE\t%s\t%s\t%s' % (item.get('id', ''), item.get('bytes', 0), item.get('reason', '')))
for item in (plan.get('images') or {}).get('keep') or []:
    print('KEEP-IMAGE\t%s\t%s' % (item.get('ref', ''), item.get('reason', '')))
for item in (plan.get('images') or {}).get('remove') or []:
    print('REMOVE-IMAGE\t%s\t%s\t%s' % (item.get('ref', ''), item.get('ageHours', 0), item.get('reason', '')))
totals = plan.get('totals') or {}
print('TOTAL\t%s\t%s\t%s' % (totals.get('bundleBytes', 0), totals.get('bundleCount', 0), totals.get('imageCount', 0)))
for warning in plan.get('warnings') or []:
    print('WARN\t%s' % warning)
for error in plan.get('errors') or []:
    print('ERROR\t%s' % error)
PY
  GC_CURRENT=""
  GC_PREVIOUS=""
  GC_PROTECTED_IDS=""
  PLAN_ERRORS=0
  while IFS=$'\t' read -r kind a b c; do
    case "$kind" in
      META) GC_CURRENT="$a"; GC_PREVIOUS="$b" ;;
      PROTECT) GC_PROTECTED_IDS="${GC_PROTECTED_IDS}${a}"$'\n'; log "KEEP   release=$a（$b）" ;;
      KEEP-BUNDLE) log "KEEP   bundle=$a bytes=$b（$c）" ;;
      REMOVE-BUNDLE) log "PLAN   bundle=$a bytes=$b（$c）" ;;
      KEEP-IMAGE) log "KEEP   image=$a（$b）" ;;
      REMOVE-IMAGE) log "PLAN   image=$a ageHours=$b（$c）" ;;
      TOTAL) log "计划释放：bundle_bytes=$a bundle_count=$b image_count=$c" ;;
      WARN) log "WARN   $a" ;;
      ERROR) log "ERROR  $a"; PLAN_ERRORS=$((PLAN_ERRORS + 1)) ;;
    esac
  done < "$TMP/gc-plan.tsv"
  if [ "$PLAN_ERRORS" -gt 0 ]; then
    die "保留计划存在错误：拒绝清理（fail-closed）"
  fi
  if [ -z "$GC_CURRENT" ]; then
    die "保留计划缺少 current：拒绝清理（fail-closed）"
  fi
  # 保护判定与只读计划同源：PROTECT 集合 + current 永远不可删；空标识按受保护处理。
  # 该函数供 bundle 目录与镜像 tag 两个删除循环复用，避免执行器再写一套保留策略。
  gc_is_protected() {
    local target="$1" protected
    [ -n "$target" ] || return 0
    [ "$target" = "$GC_CURRENT" ] && return 0
    while IFS= read -r protected; do
      [ -n "$protected" ] && [ "$protected" = "$target" ] && return 0
    done <<< "$GC_PROTECTED_IDS"
    return 1
  }
  log "保留计划保护：current=$GC_CURRENT previous=${GC_PREVIOUS:-无} protected=$(printf '%s' "$GC_PROTECTED_IDS" | grep -c . || true)"
  # bundle 删除：只接受合法 release-id 且路径必须正好是 releases/<id>；计划保护集合再次拒绝。
  while IFS=$'\t' read -r kind id bytes reason; do
    [ "$kind" = "REMOVE-BUNDLE" ] || continue
    case "$id" in
      ''|*/*|*..*|[!A-Za-z0-9]*) log "ERROR  拒绝非法 bundle 标识：$id"; GC_FAILED=1; continue ;;
    esac
    if gc_is_protected "$id"; then
      log "ERROR  拒绝删除受保护 release：$id（与保留计划 PROTECT/current 冲突）"; GC_FAILED=1; continue
    fi
    path="$ROOT/releases/$id"
    if [ ! -d "$path" ] || [ "$(dirname "$path")" != "$ROOT/releases" ]; then
      log "ERROR  bundle 路径异常，跳过：$path"; GC_FAILED=1; continue
    fi
    if [ "$DRY" -eq 1 ]; then
      RELEASED_BYTES=$((RELEASED_BYTES + bytes))
      BUNDLES_REMOVED=$((BUNDLES_REMOVED + 1))
      log "[dry-run] PRUNE bundle=$id bytes=$bytes"
    elif rm -rf -- "$path"; then
      RELEASED_BYTES=$((RELEASED_BYTES + bytes))
      BUNDLES_REMOVED=$((BUNDLES_REMOVED + 1))
      log "PRUNE  bundle=$id bytes=$bytes"
    else
      log "ERROR  删除 bundle 失败：$id"; GC_FAILED=1
    fi
  done < "$TMP/gc-plan.tsv"
  # 镜像删除：只接受 guiwei 业务仓库的 release tag；release tag 与 bundle 共用保护集合
  # （current/keep/宽限期内 previous 的镜像与 bundle 同生共死），docker rmi 对运行中引用会拒绝删除。
  while IFS=$'\t' read -r kind ref age reason; do
    [ "$kind" = "REMOVE-IMAGE" ] || continue
    case "$ref" in
      guiwei/api:*|guiwei/worker:*|guiwei/renderer:*) : ;;
      *) log "ERROR  拒绝删除非业务镜像：$ref"; GC_FAILED=1; continue ;;
    esac
    if gc_is_protected "${ref#*:}"; then
      log "ERROR  拒绝删除受保护 release 镜像：$ref（与保留计划 PROTECT/current 冲突）"; GC_FAILED=1; continue
    fi
    if [ "$DRY" -eq 1 ]; then
      IMAGES_REMOVED=$((IMAGES_REMOVED + 1))
      log "[dry-run] PRUNE image=$ref ageHours=$age"
    elif docker rmi -- "$ref" >/dev/null 2>&1; then
      IMAGES_REMOVED=$((IMAGES_REMOVED + 1))
      log "PRUNE  image=$ref ageHours=$age"
    else
      # 常见原因是镜像被容器引用（并发保护）；记失败但不中止其它删除。
      log "ERROR  删除镜像失败：$ref"; GC_FAILED=1
    fi
  done < "$TMP/gc-plan.tsv"
  [ "$GC_FAILED" -eq 0 ] || RESULT=partial
else
  log "发布产物保留清理：未启用（使用 --bundles / --images 显式开启）"
fi

# ---------------------------------------------------------------------------
# 5. 结果落盘与审计（dry-run 不写任何文件）
# ---------------------------------------------------------------------------
if [ "$DRY" -eq 1 ]; then
  log "DRY-RUN 完成：bundle_count=$BUNDLES_REMOVED image_count=$IMAGES_REMOVED planned_bytes=$RELEASED_BYTES result=planned"
else
  python3 - "$OPS_DIR/gc.json" "$RESULT" "$KEEP" "$DAYS" "$GRACE_HOURS" \
    "$BUNDLES_REMOVED" "$IMAGES_REMOVED" "$RELEASED_BYTES" <<'PY'
import json, os, sys, tempfile
from datetime import datetime, timezone
path = sys.argv[1]
result = sys.argv[2]
keep, days, grace, bundles, images, released = sys.argv[3:9]
now = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
payload = {
    'schemaVersion': 1,
    'at': now,
    'result': result,
    'policy': {'keep': int(keep), 'unusedDays': int(days), 'previousGraceHours': int(grace)},
    'removed': {'bundles': int(bundles), 'images': int(images), 'bytes': int(released)},
}
text = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
json.loads(text)
directory = os.path.dirname(os.path.abspath(path))
fd, tmp = tempfile.mkstemp(prefix='.gc.', dir=directory)
with os.fdopen(fd, 'w', encoding='utf-8') as handle:
    handle.write(text)
    handle.flush()
    os.fsync(handle.fileno())
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
  ops_audit_append gc "$RESULT" \
    "releasedBytes=$RELEASED_BYTES bundles=$BUNDLES_REMOVED images=$IMAGES_REMOVED keep=$KEEP days=$DAYS" || true
  ops_status_write >/dev/null 2>&1 || log "WARN  写 ops/status.json 失败"
fi
log "清理完成（dry_run=$DRY result=$RESULT released_bytes=$RELEASED_BYTES bundles=$BUNDLES_REMOVED images=$IMAGES_REMOVED）"
[ "$GC_FAILED" -eq 0 ] || exit "$OPS_EXIT_FAIL"
