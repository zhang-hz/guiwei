#!/usr/bin/env bash
# OSS 备份 bucket lifecycle 的只读核对与受控应用（30 天保留口径）。
#
# 职责：查询 bucket 生命周期，校验/生成受管规则 `guiwei-<env>-backups-<days>d`（前缀为
# `$GUIWEI_BACKUP_OSS_PREFIX/`，Expiration 30 天），在 `apply` 时合并保留其它规则并幂等写回；
# 写回后重新查询确认。由 `ops backup lifecycle --status|--apply` 调用。
#
# 边界：不删除/不列举备份对象、不调用 `oss_prune_remote`、不改 bucket 存储类或权限；不打印
# 凭据。规则只做 30 天过期，不做 storage-class transition（备份对象上传即 Archive）。
#
# 依赖方向：`_lib.sh`（环境/锁/审计）→ `_oss.sh`（配置/ossutil 封装）→ 本脚本 →
# `backup-lifecycle.py`（纯配置计算）。不反向 source 命令脚本。
#
# 关键不变量：
# - 保留期固定 30 天（与 backup-restore 知识文档一致）；backup-oss.env 仍是其它天数时
#   只告警，不静默沿用旧值，实际写入以本命令的 30 天为准；
# - `--apply` 持有 `.backup.lock` 并与 deploy/rollback 等变更互斥；写回前检测前缀重叠的
#   其它规则并拒绝；
# - 回读 JSON 只取首个文档（ossutil v2 的尾部 `elapsed` 行被忽略）；空输出/坏 JSON 失败，
#   不把未知回读当作“无规则”；
# - 幂等：受管规则已一致时不调用 put，不产生新的远端写；
# - status/apply/dry-run 的结论写审计；失败返回非零并输出可诊断错误，不静默退出；
# - 写回后重新查询；未达到期望即失败，不声称成功。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_oss.sh
source "$SCRIPT_DIR/_oss.sh"
needs_root

LIFECYCLE_DAYS=30
ACTION=""
DRY_RUN=0
JSON=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    status|--status) ACTION=status; shift ;;
    apply|--apply) ACTION=apply; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --json) JSON=1; shift ;;
    -h|--help)
      cat <<'EOF'
用法：ops backup lifecycle --status [--json]
      ops backup lifecycle --apply [--dry-run]

管理 OSS bucket 上备份前缀的生命周期规则（30 天保留）：
  --status   查询并核对受管规则；缺失/漂移/冲突时退出 4
  --apply    幂等写入受管规则（合并保留其它规则）；--dry-run 只输出计划
受管规则：ID=guiwei-<env>-backups-<days>d，Prefix=<backup prefix>/，Expiration 30 天。
本命令不删除现有备份对象；过期删除由 OSS 按规则执行。
退出码：0 成功/一致；1 运行失败；2 用法；3 环境/权限/锁拒绝；4 OSS 未配置/规则缺失或冲突
EOF
      exit 0 ;;
    *) die_usage "backup lifecycle 未知参数：$1" ;;
  esac
done
[ -n "$ACTION" ] || die_usage "backup lifecycle 需要 --status 或 --apply"
[ "$ACTION" = "apply" ] || [ "$DRY_RUN" -eq 0 ] || die_usage "--dry-run 只能与 --apply 一起使用"
[ "$ACTION" = "status" ] || [ "$JSON" -eq 0 ] || die_usage "--json 只能与 --status 一起使用"

oss_load_config || die_prereq "OSS 未配置或不可用（检查目标环境 backup-oss.env 与 secrets/ossutilconfig）"
PREFIX="${OSS_PREFIX%/}/"
RULE_ID="guiwei-${OPS_ENV_NAME}-backups-${LIFECYCLE_DAYS}d"
if [ "$OSS_RETAIN_DAYS" != "$LIFECYCLE_DAYS" ]; then
  log "WARN  backup-oss.env 的 GUIWEI_BACKUP_OSS_RETAIN_DAYS=$OSS_RETAIN_DAYS 与 30 天口径不一致；本次 lifecycle 仍按 $LIFECYCLE_DAYS 天核对/写入，应用侧清理需同步配置"
fi

TMP_DIR=$(mktemp -d /tmp/guiwei-lifecycle.XXXXXX)
cleanup() { rm -rf "$TMP_DIR"; ops_lock_release 2>/dev/null || true; }
trap cleanup EXIT
RAW="$TMP_DIR/current.raw.json"
CURRENT="$TMP_DIR/current.json"
DESIRED="$TMP_DIR/desired.json"
PLAN="$TMP_DIR/plan.json"
PLAN_ERR="$TMP_DIR/plan.err"
: > "$CURRENT"

# 所有结论都写审计（status/apply/dry-run 的成功、漂移、冲突与失败）；审计目录不存在时
# ops_audit_append 静默跳过，不影响命令结果。
lifecycle_audit() {
  local result="$1" summary="$2"
  ops_audit_append backup "$result" \
    "lifecycle $ACTION $summary rule=$RULE_ID days=$LIFECYCLE_DAYS" \
    "oss://$OSS_BUCKET/$PREFIX" || true
}

# 查询 bucket lifecycle，并把 ossutil 输出规范化为纯 JSON。
# 返回：0 成功（NoSuchLifecycle 视为空配置）；1 OSS 查询失败；2 JSON 提取/解析失败。
lifecycle_query() {
  local raw="$1" out="$2" err="$3"
  if oss_cmd api get-bucket-lifecycle --bucket "$OSS_BUCKET" --output-format json > "$raw" 2> "$err"; then
    if python3 "$SCRIPT_DIR/backup-lifecycle.py" extract --raw "$raw" --out "$out"; then
      return 0
    fi
    return 2
  fi
  if grep -q 'NoSuchLifecycle' "$err"; then
    log "INFO  bucket 当前没有 lifecycle 配置"
    : > "$out"
    return 0
  fi
  return 1
}

# 计划失败时输出可诊断原因：优先读取 backup-lifecycle.py 的 error 字段，其次输出 stderr 尾部。
print_plan_diagnostic() {
  if [ -s "$PLAN" ]; then
    python3 - "$PLAN" <<'PY' || true
import json, sys
try:
    payload = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    print('lifecycle 计划输出不是可解析 JSON', file=sys.stderr)
    sys.exit(0)
error = payload.get('error') if isinstance(payload, dict) else None
print(f"lifecycle 计划错误：{error}" if error else 'lifecycle 计划输出缺少 error 字段', file=sys.stderr)
PY
  fi
  [ -s "$PLAN_ERR" ] && { tail -5 "$PLAN_ERR" >&2 || true; } || true
}

log "查询 bucket lifecycle：bucket=$OSS_BUCKET prefix=$PREFIX"
QUERY_RC=0
lifecycle_query "$RAW" "$CURRENT" "$TMP_DIR/get.err" || QUERY_RC=$?
case "$QUERY_RC" in
  0) : ;;
  1) tail -5 "$TMP_DIR/get.err" >&2 || true
     lifecycle_audit failure "query failed"
     die_prereq "查询 bucket lifecycle 失败（OSS 权限/网络/配置）" ;;
  2) lifecycle_audit failure "readback JSON parse failed"
     die "无法解析 bucket lifecycle 回读输出（ossutil JSON 提取失败）；拒绝按空配置继续" ;;
  *) lifecycle_audit failure "query unexpected rc=$QUERY_RC"
     die "查询 bucket lifecycle 返回未知状态（exit $QUERY_RC）" ;;
esac

# 生成计划；不在函数内切换调用方 errexit。返回码与 backup-lifecycle.py 一致：
# 0 可继续、4 业务冲突/漂移、其它为执行或解析失败；调用方必须显式处理返回值。
run_plan() {
  local mode="$1" rc=0
  local args=(--current "$CURRENT" --rule-id "$RULE_ID" --prefix "$PREFIX" --days "$LIFECYCLE_DAYS")
  if [ "$mode" = "plan" ]; then
    args+=(--out "$DESIRED")
  fi
  : > "$PLAN_ERR"
  if python3 "$SCRIPT_DIR/backup-lifecycle.py" "$mode" "${args[@]}" > "$PLAN" 2> "$PLAN_ERR"; then
    rc=0
  else
    rc=$?
  fi
  return "$rc"
}

print_human_status() {
  python3 - "$PLAN" "$OSS_BUCKET" "$PREFIX" "$RULE_ID" "$LIFECYCLE_DAYS" "$OPS_ENV_NAME" <<'PY'
import json, sys
plan_path, bucket, prefix, rule_id, days, environment = sys.argv[1:7]
plan = json.load(open(plan_path, encoding='utf-8'))
print(f"环境：{environment}")
print(f"bucket：{bucket}")
print(f"前缀：{prefix}")
print(f"受管规则：{rule_id}；期望保留 {days} 天")
print(f"规则总数：{plan.get('rulesTotal')}；受管规则存在：{plan.get('managedPresent')}")
print(f"状态：{'一致' if plan.get('compliant') else '缺失/漂移'}"
      + (f"（{plan.get('problem')}）" if plan.get('problem') else ""))
for item in plan.get('conflicts') or []:
    print(f"冲突：{item.get('id')} prefix={item.get('prefix')} {item.get('reason')}")
PY
}

if [ "$ACTION" = "status" ]; then
  PLAN_RC=0
  run_plan status || PLAN_RC=$?
  case "$PLAN_RC" in
    0|4)
      # 0=一致、4=缺失/漂移/冲突：两者计划文件都可解析，按业务结论输出并区分退出码。
      if [ "$JSON" -eq 1 ]; then
        JSON_OUT="$TMP_DIR/status-out.json"
        python3 - "$PLAN" "$OSS_BUCKET" "$PREFIX" > "$JSON_OUT" <<'PY'
import json, sys
plan_path, bucket, prefix = sys.argv[1:4]
plan = json.load(open(plan_path, encoding='utf-8'))
plan['bucket'] = bucket
plan['prefix'] = prefix
print(json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=True))
PY
        cat "$JSON_OUT"
      else
        print_human_status
      fi
      if [ "$PLAN_RC" -eq 0 ]; then
        lifecycle_audit success "ok"
        log "RESULT PASS  lifecycle 与 30 天保留口径一致（$RULE_ID）"
        echo "OPS_LIFECYCLE_STATUS=ok"
        exit 0
      fi
      lifecycle_audit failure "drift"
      log "RESULT FAIL  lifecycle 缺失/漂移或与其它规则冲突（$RULE_ID）"
      echo "OPS_LIFECYCLE_STATUS=drift"
      exit "$OPS_EXIT_PREREQ"
      ;;
    *)
      # 解析/执行失败不是“缺失/漂移”，必须给诊断并写审计，不能静默退出。
      print_plan_diagnostic
      lifecycle_audit failure "status plan failed rc=$PLAN_RC"
      die "lifecycle 状态检查失败（exit $PLAN_RC）；未按缺失/漂移处理，也未写 OSS"
      ;;
  esac
fi

# apply：先按同一逻辑计划；冲突或解析失败都拒绝写回，避免覆盖他人的生命周期策略。
PLAN_RC=0
run_plan plan || PLAN_RC=$?
case "$PLAN_RC" in
  0) : ;;
  4) print_human_status >&2 || true
     lifecycle_audit failure "plan conflict"
     die_prereq "无法生成 lifecycle 计划（规则冲突或配置不可解析）" ;;
  *) print_plan_diagnostic
     lifecycle_audit failure "plan failed rc=$PLAN_RC"
     die "无法生成 lifecycle 计划（exit $PLAN_RC）；未写 OSS" ;;
esac
ACTION_KIND=""
if ! ACTION_KIND=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1],encoding="utf-8")).get("action"))' "$PLAN"); then
  print_plan_diagnostic
  lifecycle_audit failure "plan result parse failed"
  die "无法读取 lifecycle 计划结果；未写 OSS"
fi
case "$ACTION_KIND" in
  noop|update) : ;;
  *) lifecycle_audit failure "unexpected plan action=$ACTION_KIND"
     die "lifecycle 计划返回未知动作：$ACTION_KIND" ;;
esac
if [ "$DRY_RUN" -eq 1 ]; then
  print_human_status
  lifecycle_audit success "apply dry-run action=$ACTION_KIND"
  log "dry-run：action=$ACTION_KIND；未写 OSS、未删除任何备份"
  echo "OPS_LIFECYCLE_DRYRUN=$ACTION_KIND"
  exit 0
fi

ops_lock_acquire backup
ops_lock_mark "backup.lifecycle-apply"
CONFLICT_LOCKS=$(ops_change_lock_conflicts backup || true)
if [ -n "$CONFLICT_LOCKS" ]; then
  lifecycle_audit failure "blocked by concurrent change"
  printf '%s [lifecycle] FAIL  其它变更正在执行，拒绝写 bucket lifecycle：\n%s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$CONFLICT_LOCKS" >&2
  exit "$OPS_EXIT_ENV"
fi

if [ "$ACTION_KIND" = "noop" ]; then
  log "幂等：受管规则已一致，不写 OSS（$RULE_ID，$LIFECYCLE_DAYS 天）"
  lifecycle_audit success "noop"
  echo "OPS_LIFECYCLE_APPLY=noop"
  exit 0
fi
[ -s "$DESIRED" ] || { lifecycle_audit failure "plan missing desired"; die "内部错误：plan 要求更新但没有生成期望配置"; }
log "写回 bucket lifecycle：rule=$RULE_ID days=$LIFECYCLE_DAYS（合并保留现有非受管规则）"
if ! oss_cmd api put-bucket-lifecycle --bucket "$OSS_BUCKET" \
    --lifecycle-configuration "$(cat "$DESIRED")" > "$TMP_DIR/put.log" 2>&1; then
  tail -5 "$TMP_DIR/put.log" >&2 || true
  lifecycle_audit failure "put failed"
  die "写回 bucket lifecycle 失败"
fi

# 写回后重新查询核对，避免“命令成功但规则未生效”。
QUERY_RC=0
lifecycle_query "$RAW" "$CURRENT" "$TMP_DIR/get2.err" || QUERY_RC=$?
case "$QUERY_RC" in
  0) : ;;
  1) tail -5 "$TMP_DIR/get2.err" >&2 || true
     lifecycle_audit failure "verify query failed"
     die "写回后查询 lifecycle 失败；不声称成功" ;;
  2) lifecycle_audit failure "verify JSON parse failed"
     die "写回后回读 JSON 提取/解析失败；不声称成功" ;;
  *) lifecycle_audit failure "verify query rc=$QUERY_RC"
     die "写回后查询 lifecycle 返回未知状态（exit $QUERY_RC）；不声称成功" ;;
esac
VERIFY_RC=0
run_plan status || VERIFY_RC=$?
case "$VERIFY_RC" in
  0)
    lifecycle_audit success "verified"
    log "RESULT PASS  lifecycle 已写入并核对一致（$RULE_ID，$LIFECYCLE_DAYS 天；未删除现有备份）"
    echo "OPS_LIFECYCLE_APPLY=updated"
    echo "OPS_LIFECYCLE_RULE=$RULE_ID"
    ;;
  4)
    print_human_status >&2 || true
    lifecycle_audit failure "verification drift"
    die_prereq "写回后核对未通过（规则缺失/漂移/冲突）" ;;
  *)
    print_plan_diagnostic
    lifecycle_audit failure "verification failed rc=$VERIFY_RC"
    die "写回后核对失败（exit $VERIFY_RC）；不声称成功" ;;
esac
