#!/usr/bin/env bash
# 既有数据漂移的受控修复入口：file_refs 悬空引用 / 超期有界数据。
#
# 职责：执行随控制面安装的 `infra/prod/sql/repair/repair_*.sql`（dev 缺安装态时回退仓库）：
# - `--dry-run`（默认）只读报告各项 pending 数量；
# - `--apply --yes` 在维护态（maintenance paused）下逐目标执行，每批单事务，循环到 deleted=0，
#   最后再跑一次只读预检确认 pending=0；apply 前要求存在最近已校验备份（本地归档或 OSS）。
#
# 边界：不执行迁移、不重建派生数据、不删文件本体（file_refs 清理后由媒体 GC 回收对象）、
# 不修其它不变量；不打印 secrets；不自动进入/退出维护态。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由 `ops.sh` 分派，不反向 source 命令脚本；
# 数据库访问只经 `compose exec -T postgres psql`。
#
# 关键不变量：
# - apply 必须显式 `--yes`、维护态 paused、存在最近已校验备份，否则拒绝对数据库写入；
# - 每个目标每次最多删 5000 行/表（`guiwei.repair_batch_limit`），批间独立事务；失败只回滚当前批
#   并输出累计计数（已提交批次可安全重跑，SQL 幂等）；
# - apply 结束必须复跑只读预检 pending=0，否则非 0 退出（不把“部分修复”报成功）；
# - 审计双层：SQL 写 `audit_logs(ops.data_repair)`；宿主写 `ops_audit_append db-repair`；
# - 只接受白名单目标名，不接受任意 SQL 路径/表名。
#
# 用法：ops db-repair --dry-run [--target all|file-refs,lifecycle] [--json]
#       ops db-repair --apply --yes [--target ...] [--json]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
trap 'ops_lock_release 2>/dev/null || true' EXIT

needs_root

MODE="dry-run"
APPLY=0
YES=0
JSON=0
TARGET_SPEC="all"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) MODE="dry-run"; shift ;;
    --apply) MODE="apply"; APPLY=1; shift ;;
    --yes) YES=1; shift ;;
    --json) JSON=1; shift ;;
    --target)
      [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "--target 需要一个值（all|file-refs,lifecycle）"
      TARGET_SPEC="$2"; shift 2 ;;
    *) die_usage "db-repair 未知参数：$1" ;;
  esac
done
if [ "$APPLY" -eq 1 ] && [ "$YES" -ne 1 ]; then
  die_usage "--apply 必须显式附加 --yes（修复会写数据库）"
fi
if [ "$APPLY" -ne 1 ] && [ "$YES" -eq 1 ]; then
  die_usage "--yes 只能与 --apply 一起使用"
fi

# 目标白名单 → SQL 文件名（安装态 sql/repair 下）。
declare -A TARGET_SQL=(
  [file-refs]="repair_file_refs_orphans.sql"
  [lifecycle]="repair_expired_rows.sql"
)
TARGETS=()
if [ "$TARGET_SPEC" = "all" ]; then
  TARGETS=(file-refs lifecycle)
else
  IFS=',' read -r -a REQUESTED <<< "$TARGET_SPEC"
  for name in "${REQUESTED[@]}"; do
    [ -n "$name" ] || continue
    [ -n "${TARGET_SQL[$name]:-}" ] || die_usage "--target 只允许 all 或 file-refs,lifecycle 的组合（非法：$name）"
    case " ${TARGETS[*]} " in *" $name "*) ;; *) TARGETS+=("$name") ;; esac
  done
  [ "${#TARGETS[@]}" -gt 0 ] || die_usage "--target 不能为空"
fi

# 安装态优先、仓库回退（仅 dev 演练需要）。
RECONCILE_SQL_DIR="${GUIWEI_RECONCILE_SQL_DIR:-$APP/infra/prod/sql/reconcile}"
REPAIR_SQL_DIR="${GUIWEI_REPAIR_SQL_DIR:-$APP/infra/prod/sql/repair}"
if [ ! -d "$RECONCILE_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/reconcile" ]; then
  RECONCILE_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/reconcile"
fi
if [ ! -d "$REPAIR_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/repair" ]; then
  REPAIR_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/repair"
fi
# 控制面完整性 fail-closed：修复 SQL 必须与 reconcile 固定清单一起齐全，避免执行部分文件冒充修复。
if ! ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"; then
  die_prereq "控制面 SQL 不完整（reconcile 13 + repair 固定清单）：$OPS_LABEL_SQL_PROBLEM；请先部署完整控制面"
fi
for target in "${TARGETS[@]}"; do
  [ -f "$REPAIR_SQL_DIR/${TARGET_SQL[$target]}" ] || die_prereq "缺少修复 SQL：$REPAIR_SQL_DIR/${TARGET_SQL[$target]}"
done

maintenance_state() {
  python3 - "$OPS_DIR/maintenance.json" <<'PY' 2>/dev/null || true
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(0)
print(data.get('state') or '')
PY
}

# 最近已校验备份（本地归档或 OSS 权威）；apply 前必须有，避免无回滚点的数据修复。
backup_gate() {
  python3 - "$OPS_DIR" <<'PY'
import json, os, sys
from datetime import datetime, timezone
ops_dir = sys.argv[1]
now = datetime.now(timezone.utc)
for name, key in (('backup.json', 'lastBackup'), ('backup-local.json', 'lastLocalBackup')):
    path = os.path.join(ops_dir, name)
    try:
        data = json.load(open(path, encoding='utf-8'))
    except Exception:
        continue
    record = data.get(key) or {}
    if record.get('status') != 'ok' or record.get('verified') is not True:
        continue
    at = record.get('at') or ''
    try:
        age_hours = (now - datetime.strptime(at, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)).total_seconds() / 3600
    except Exception:
        continue
    if age_hours > 72:
        continue
    print(f"{record.get('backupId') or 'unknown'}|{age_hours:.1f}")
    raise SystemExit(0)
raise SystemExit(1)
PY
}

if [ "$APPLY" -eq 1 ]; then
  state=$(maintenance_state)
  [ "$state" = "paused" ] || die_env "数据修复要求维护态为 paused（当前：${state:-unknown}）；先执行 ops maintenance pause"
  conflict=$(ops_change_lock_conflicts db-repair || true)
  [ -z "$conflict" ] || die_env "另一个变更正在进行（锁：$conflict），拒绝数据修复"
  backup_info=$(backup_gate) || die_prereq "未找到 72 小时内已校验的备份；先执行 ops backup（禁止无回滚点修复数据）"
  ops_lock_acquire db-repair
  ops_lock_mark "db-repair"
  log "数据修复前置通过：维护态 paused；备份 $(printf '%s' "$backup_info" | cut -d'|' -f1)（$(printf '%s' "$backup_info" | cut -d'|' -f2)h）"
fi

db_user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
db_name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
[ -n "$db_user" ] && [ -n "$db_name" ] || die_env "无法读取 postgres 容器的 POSTGRES_USER/POSTGRES_DB"
# 修复目标表必须存在（旧 schema 无这些表时拒绝，不静默跳过冒充成功）。
for required in file_refs sessions; do
  present=$(compose exec -T postgres psql -X -q -A -t -U "$db_user" -d "$db_name" \
    -c "select to_regclass('public.$required') is not null" 2>/dev/null | tr -d '[:space:]' || true)
  [ "$present" = "t" ] || die_prereq "修复目标表不存在：public.$required（schema 过旧或迁移未完成）"
done

# 执行一个修复 SQL；输出每行 `check|pending|deleted`。参数经自定义 GUC 注入，事务级生效。
run_repair_sql() {
  local sql_file="$1" apply_flag="$2"
  compose exec -T postgres psql -X -q -A -t -F '|' -v ON_ERROR_STOP=1 --single-transaction \
    -c "SET guiwei.repair_apply = '${apply_flag}'" \
    -c "SET guiwei.repair_source = 'ops_db_repair'" \
    -c "SET guiwei.repair_batch_limit = '5000'" \
    -U "$db_user" -d "$db_name" -f - < "$sql_file"
}

# 解析并累计一次执行结果：设置 SUM_PENDING/SUM_DELETED，并收集明细行。
SUM_PENDING=0
SUM_DELETED=0
DETAILS=""
parse_repair_output() {
  local output="$1" check pending deleted
  SUM_PENDING=0
  SUM_DELETED=0
  DETAILS=""
  while IFS='|' read -r check pending deleted; do
    [ -n "$check" ] || continue
    case "${pending:-}" in ''|*[!0-9]*) pending=0 ;; esac
    case "${deleted:-}" in ''|*[!0-9]*) deleted=0 ;; esac
    SUM_PENDING=$((SUM_PENDING + pending))
    SUM_DELETED=$((SUM_DELETED + deleted))
    DETAILS="${DETAILS}${DETAILS:+,}${check}:pending=${pending},deleted=${deleted}"
  done <<< "$output"
}

TOTAL_DELETED=0
JSON_TARGETS=""
for target in "${TARGETS[@]}"; do
  sql_file="$REPAIR_SQL_DIR/${TARGET_SQL[$target]}"
  if [ "$APPLY" -ne 1 ]; then
    output=$(run_repair_sql "$sql_file" false) || die "预检失败（只读，目标 $target）；未修改数据库"
    parse_repair_output "$output"
    if [ "$JSON" -ne 1 ]; then
      printf 'REPAIR_SUMMARY target=%s pending=%s details=%s\n' "$target" "$SUM_PENDING" "${DETAILS:-none}"
    fi
    JSON_TARGETS="${JSON_TARGETS}${JSON_TARGETS:+,}{\"target\":\"$target\",\"pending\":$SUM_PENDING,\"deleted\":0,\"batches\":0}"
    continue
  fi
  # apply：循环直到本目标 deleted=0（每轮 ≤5000/表）；上限防异常数据导致无限循环。
  batches=0
  target_deleted=0
  while :; do
    output=$(run_repair_sql "$sql_file" true) \
      || die "修复失败（目标 $target）：当前批已回滚；累计 deleted=$target_deleted batches=$batches，可安全重跑（幂等）"
    parse_repair_output "$output"
    batches=$((batches + 1))
    target_deleted=$((target_deleted + SUM_DELETED))
    TOTAL_DELETED=$((TOTAL_DELETED + SUM_DELETED))
    if [ "$SUM_PENDING" -eq 0 ] || [ "$SUM_DELETED" -eq 0 ]; then
      break
    fi
    if [ "$batches" -ge 200 ]; then
      die "修复批次超过安全上限（目标 $target，200 批）；累计 deleted=$target_deleted，请检查后重跑（幂等）"
    fi
  done
  # 复跑只读预检：必须 pending=0，否则不把部分修复报成功。
  output=$(run_repair_sql "$sql_file" false) || die "修复后预检执行失败（目标 $target）"
  parse_repair_output "$output"
  [ "$SUM_PENDING" -eq 0 ] || die "修复后仍有 pending（目标 $target 剩余 $SUM_PENDING）；检查剩余原因后重跑（幂等）"
  [ "$JSON" -ne 1 ] && printf 'REPAIR_APPLIED target=%s deleted=%s batches=%s\n' "$target" "$target_deleted" "$batches"
  JSON_TARGETS="${JSON_TARGETS}${JSON_TARGETS:+,}{\"target\":\"$target\",\"pending\":0,\"deleted\":$target_deleted,\"batches\":$batches}"
done

if [ "$APPLY" -eq 1 ]; then
  ops_audit_append "db-repair" "success" \
    "targets=$(IFS=,; printf '%s' "${TARGETS[*]}") deleted=$TOTAL_DELETED" \
    "db:$(basename "$db_name")"
fi
if [ "$JSON" -eq 1 ]; then
  if [ "$APPLY" -eq 1 ]; then
    printf '{"ok":true,"mode":"apply","deleted":%s,"targets":[%s]}\n' "$TOTAL_DELETED" "$JSON_TARGETS"
  else
    printf '{"ok":true,"mode":"dry-run","targets":[%s]}\n' "$JSON_TARGETS"
  fi
else
  if [ "$APPLY" -eq 1 ]; then
    printf 'DB_REPAIR_APPLIED deleted=%s targets=%s\n' "$TOTAL_DELETED" "$(IFS=,; printf '%s' "${TARGETS[*]}")"
    printf '下一步：复跑 ops doctor（db.invariants 应无差异），然后 ops maintenance resume。\n'
  else
    printf 'DB_REPAIR_PREVIEW targets=%s\n' "$(IFS=,; printf '%s' "${TARGETS[*]}")"
    printf '执行 --apply --yes 修复（要求维护态 paused 且存在 72h 内已校验备份）。\n'
  fi
fi
