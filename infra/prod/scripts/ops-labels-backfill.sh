#!/usr/bin/env bash
# 部署/回滚切换窗口补码入口：为无绑定历史的物品/收纳盒补发标签码（唯一执行面）。
#
# 职责：执行随控制面归档安装的 `infra/prod/sql/repair/backfill_label_codes.sql`：
# `--dry-run` 只读报告候选数/合法待用户补码数；`--apply --yes` 在维护态（maintenance paused）下
# 按批（默认 ≤5000/批）补码，每批一个事务，写
# `audit_logs(action='codes.issue', summary.source=deploy_backfill|rollback_backfill)`，幂等重跑 0 条。
# 安装态 SQL 缺失时回退仓库 `scripts/db/repair/`（仅 dev 演练）。
#
# 候选口径：只处理**没有任何绑定历史**的实体（旧镜像在切换窗口创建）。有绑定历史但当前无开放
# 绑定的实体（最近码 retired / 转移后的原实体）是合法产品状态，不自动补码，只以
# `needs_code_skipped` 计数提示用户主动换新码；口径与 reconcile 07c 完全一致。
#
# 边界：不迁移数据库结构、不删除数据、不改实体列、不写 label_prints、不创建模板；
# 不判断业务许可（家庭归属由 SQL 内既有实体决定）；不打印 secrets；不自动进入/退出维护态。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由 `ops.sh` 分派，不反向 source 命令脚本；
# 数据库访问只经 `compose exec -T postgres psql`。
#
# 关键不变量：
# - apply 必须显式 `--yes` 且维护态为 paused，否则退出 3；dry-run 不写库；
# - 每批单事务（psql --single-transaction）：该批失败整体回滚、不部分提交；批间独立，
#   失败时已提交批次可安全重跑（幂等）并在输出中给出累计计数；
# - 单批 ≤5000（`--batch-limit` 可调小，用于演练/容量验证），apply 循环直到 remaining_candidates=0；
# - 编号来自命名空间计数器（SQL 内行锁分配），窗口实体在旧码家庭不会从 1 重排触发唯一冲突；
# - 缺命名空间 fail-closed：只要候选中存在缺命名空间家庭，apply 由 SQL 守卫 RAISE 拒绝，
#   dry-run 以非 0 退出并给出可操作错误；
# - 幂等：SQL 只处理无任何绑定历史的实体，复跑 0 条；
# - schema < 0028（无 codes 表）时拒绝执行并提示先完成迁移；
# - 输出只含计数（BACKFILL_SUMMARY/BACKFILL_APPLIED），不含密钥与原文。
#
# 用法：ops-labels-backfill.sh --dry-run [--json] [--batch-limit N]
#       ops-labels-backfill.sh --apply --yes [--source deploy_backfill|rollback_backfill] [--json] [--batch-limit N]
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
SOURCE="deploy_backfill"
BATCH_LIMIT=5000
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) MODE="dry-run"; shift ;;
    --apply) MODE="apply"; APPLY=1; shift ;;
    --yes) YES=1; shift ;;
    --json) JSON=1; shift ;;
    --source)
      [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "--source 需要一个值（deploy_backfill|rollback_backfill）"
      SOURCE="$2"; shift 2 ;;
    --batch-limit)
      [ "$#" -ge 2 ] && [ -n "${2:-}" ] || die_usage "--batch-limit 需要一个值（1..5000）"
      BATCH_LIMIT="$2"; shift 2 ;;
    *) die_usage "labels-backfill 未知参数：$1" ;;
  esac
done
case "$SOURCE" in
  deploy_backfill|rollback_backfill) : ;;
  *) die_usage "--source 只允许 deploy_backfill 或 rollback_backfill" ;;
esac
case "$BATCH_LIMIT" in
  ''|*[!0-9]*) die_usage "--batch-limit 必须是 1..5000 的正整数" ;;
esac
if [ "$BATCH_LIMIT" -lt 1 ] || [ "$BATCH_LIMIT" -gt 5000 ]; then
  die_usage "--batch-limit 必须是 1..5000 的正整数（设计上限 5000，避免长事务/长锁）"
fi

if [ "$APPLY" -eq 1 ] && [ "$YES" -ne 1 ]; then
  die_usage "--apply 必须显式附加 --yes（补码写数据库）"
fi
if [ "$APPLY" -ne 1 ] && [ "$YES" -eq 1 ]; then
  die_usage "--yes 只能与 --apply 一起使用"
fi

# 安装态优先、仓库回退（仅 dev 演练需要）；显式覆盖只用于排障。
SQL_FILE="${GUIWEI_LABELS_BACKFILL_SQL:-$APP/infra/prod/sql/repair/backfill_label_codes.sql}"
if [ ! -f "$SQL_FILE" ]; then
  SQL_FILE="$SCRIPT_DIR/../../../scripts/db/repair/backfill_label_codes.sql"
fi
[ -f "$SQL_FILE" ] || die_prereq "缺少补码 SQL：期望 $APP/infra/prod/sql/repair/backfill_label_codes.sql（或仓库 scripts/db/repair/backfill_label_codes.sql）"

# 维护态要求：补码会写码域与审计，必须与应用写入隔离。
MAINT_STATE_FILE="$OPS_DIR/maintenance.json"
maintenance_state() {
  python3 - "$MAINT_STATE_FILE" <<'PY' 2>/dev/null || true
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    raise SystemExit(0)
print(data.get('state') or '')
PY
}
if [ "$APPLY" -eq 1 ]; then
  state=$(maintenance_state)
  [ "$state" = "paused" ] || die_env "补码要求维护态为 paused（当前：${state:-unknown}）；先执行 ops maintenance pause"
  conflict=$(ops_change_lock_conflicts labels-backfill || true)
  [ -z "$conflict" ] || die_env "另一个变更正在进行（锁：$conflict），拒绝补码"
  ops_lock_acquire labels-backfill
  ops_lock_mark "labels-backfill"
fi

db_user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '\r\n' || true)
db_name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '\r\n' || true)
[ -n "$db_user" ] && [ -n "$db_name" ] || die_env "无法读取 postgres 容器的 POSTGRES_USER/POSTGRES_DB"

# 迁移版本探测：pre-0028 库没有 codes 表，补码 SQL 无从执行。
codes_present=$(compose exec -T postgres psql -X -q -A -t -U "$db_user" -d "$db_name" \
  -c "select to_regclass('public.codes') is not null" 2>/dev/null | tr -d '[:space:]' || true)
if [ "$codes_present" != "t" ]; then
  die_prereq "数据库 schema < 0028（无 public.codes）：请先完成迁移/部署，再执行补码"
fi

# SQL 是纯 SQL（不依赖 psql 元命令），执行参数经自定义 GUC 注入；--single-transaction 把
# SET 与 SQL 语句包在同一事务里，失败整批回滚。单次最多处理 BATCH_LIMIT 个候选。
run_psql() {
  local apply_flag="$1"
  compose exec -T postgres psql -X -q -A -t -F '|' -v ON_ERROR_STOP=1 --single-transaction \
    -c "SET guiwei.backfill_apply = '${apply_flag}'" \
    -c "SET guiwei.backfill_source = '${SOURCE}'" \
    -c "SET guiwei.backfill_batch_limit = '${BATCH_LIMIT}'" \
    -U "$db_user" -d "$db_name" -f - < "$SQL_FILE"
}

# 解析 SQL 汇总行（9 列；顺序由 backfill_label_codes.sql 末尾 SELECT 固定）。
parse_summary() {
  IFS='|' read -r P_CANDIDATES P_BATCH_SIZE P_CODES P_BINDINGS P_AUDITS P_NAMESPACES P_MISSING P_SKIPPED P_REMAINING <<< "$1"
  P_CANDIDATES=${P_CANDIDATES:-0}
  P_BATCH_SIZE=${P_BATCH_SIZE:-0}
  P_CODES=${P_CODES:-0}
  P_BINDINGS=${P_BINDINGS:-0}
  P_AUDITS=${P_AUDITS:-0}
  P_NAMESPACES=${P_NAMESPACES:-0}
  P_MISSING=${P_MISSING:-0}
  P_SKIPPED=${P_SKIPPED:-0}
  P_REMAINING=${P_REMAINING:-0}
}

if [ "$APPLY" -ne 1 ]; then
  output=$(run_psql false) || die "补码预检失败（只读）；未修改数据库"
  parse_summary "$output"
  if [ "$P_MISSING" -gt 0 ]; then
    die_prereq "补码预检发现 $P_MISSING 个无码实体所属家庭缺少 code_namespaces 行；先修复命名空间再补码（禁止静默跳过），未修改数据库"
  fi
  if [ "$JSON" -eq 1 ]; then
    printf '{"ok":true,"mode":"dry-run","candidates":%s,"needsCodeSkipped":%s,"batchSize":%s,"batchLimit":%s,"missingNamespaces":%s,"source":"%s"}\n' \
      "$P_CANDIDATES" "$P_SKIPPED" "$P_BATCH_SIZE" "$BATCH_LIMIT" "$P_MISSING" "$SOURCE"
  else
    printf 'BACKFILL_SUMMARY candidates=%s needs_code_skipped=%s batch_limit=%s\n' \
      "$P_CANDIDATES" "$P_SKIPPED" "$BATCH_LIMIT"
    if [ "$P_CANDIDATES" -eq 0 ]; then
      printf '无需补码：没有无绑定历史的物品/收纳盒。\n'
    else
      printf '发现 %s 个切换窗口无码实体（本次最多处理 %s 个）；执行 --apply --yes 分批补齐。\n' \
        "$P_CANDIDATES" "$P_BATCH_SIZE"
    fi
    if [ "$P_SKIPPED" -gt 0 ]; then
      printf '另有 %s 个实体已有绑定历史但当前无开放绑定（retired/转移后的原实体）：属合法状态，\n' "$P_SKIPPED"
      printf '本命令不会自动补码；如需换新码，请由用户在物品/收纳盒详情执行「换新码」。\n'
    fi
  fi
  exit 0
fi

TOTAL_CODES=0
TOTAL_BINDINGS=0
TOTAL_AUDITS=0
TOTAL_NAMESPACES=0
TOTAL_BATCHES=0
TOTAL_CANDIDATES=0
NEEDS_CODE_SKIPPED=0
# 安全上限：即使 SQL/数据异常也不无限循环；正常 total/limit+1 批即可结束。
MAX_BATCHES=$(( (1000000 / BATCH_LIMIT) + 2 ))
while :; do
  output=$(run_psql true) || die "补码失败：当前批事务已整体回滚（此前已提交批次可安全重跑）；累计 codes_created=$TOTAL_CODES batches=$TOTAL_BATCHES"
  parse_summary "$output"
  if [ "$P_MISSING" -gt 0 ]; then
    # 守卫保证 apply 时不可能静默跳过缺命名空间家庭；双保险防止执行面被替换成旧 SQL。
    die "补码失败：有 $P_MISSING 个无码实体缺少 code_namespaces 行（SQL 守卫未生效，请检查安装态 SQL）；累计 codes_created=$TOTAL_CODES"
  fi
  if [ "$TOTAL_BATCHES" -eq 0 ]; then
    TOTAL_CANDIDATES=$P_CANDIDATES
    NEEDS_CODE_SKIPPED=$P_SKIPPED
  fi
  TOTAL_CODES=$((TOTAL_CODES + P_CODES))
  TOTAL_BINDINGS=$((TOTAL_BINDINGS + P_BINDINGS))
  TOTAL_AUDITS=$((TOTAL_AUDITS + P_AUDITS))
  TOTAL_NAMESPACES=$((TOTAL_NAMESPACES + P_NAMESPACES))
  TOTAL_BATCHES=$((TOTAL_BATCHES + 1))
  if [ "$P_BATCH_SIZE" -eq 0 ] || [ "$P_REMAINING" -eq 0 ]; then
    break
  fi
  if [ "$TOTAL_BATCHES" -ge "$MAX_BATCHES" ]; then
    die "补码批次超过安全上限（$MAX_BATCHES 批）；已补 codes_created=$TOTAL_CODES，请检查数据后重跑（幂等）"
  fi
done
ops_audit_append "labels-backfill" "success" \
  "codes_created=$TOTAL_CODES bindings_created=$TOTAL_BINDINGS source=$SOURCE batches=$TOTAL_BATCHES batch_limit=$BATCH_LIMIT" \
  "db:$(basename "$db_name")"
if [ "$JSON" -eq 1 ]; then
  printf '{"ok":true,"mode":"apply","candidates":%s,"codesCreated":%s,"bindingsCreated":%s,"auditsCreated":%s,"namespacesUpdated":%s,"batches":%s,"batchLimit":%s,"needsCodeSkipped":%s,"source":"%s"}\n' \
    "$TOTAL_CANDIDATES" "$TOTAL_CODES" "$TOTAL_BINDINGS" "$TOTAL_AUDITS" "$TOTAL_NAMESPACES" \
    "$TOTAL_BATCHES" "$BATCH_LIMIT" "$NEEDS_CODE_SKIPPED" "$SOURCE"
else
  printf 'BACKFILL_APPLIED candidates=%s codes_created=%s bindings_created=%s audits_created=%s namespaces_updated=%s batches=%s batch_limit=%s needs_code_skipped=%s\n' \
    "$TOTAL_CANDIDATES" "$TOTAL_CODES" "$TOTAL_BINDINGS" "$TOTAL_AUDITS" "$TOTAL_NAMESPACES" \
    "$TOTAL_BATCHES" "$BATCH_LIMIT" "$NEEDS_CODE_SKIPPED"
  if [ "$NEEDS_CODE_SKIPPED" -gt 0 ]; then
    printf '注意：%s 个实体已有绑定历史但当前无开放绑定（retired/转移后的原实体），未自动补码；如需换新码请用户主动操作。\n' "$NEEDS_CODE_SKIPPED"
  fi
  printf '下一步：复跑 ops doctor，确认 labels.entity_without_open_binding 为 0，然后 ops maintenance resume。\n'
fi
