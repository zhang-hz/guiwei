#!/usr/bin/env bash
# 隔离恢复演练：恢复 DB 到隔离库 + 媒体到临时目录，校验行数/静态数据/媒体数/业务 smoke。
# 禁止覆盖生产：只接受隔离库名；必须 --yes；默认清理隔离资源（--keep 保留供人工检查）。
# 用法：bash restore-check.sh [--backup <目录>|--latest] --yes [--keep]
#
# 模型域口径：当前生产为模型库 schema（models/model_revisions/model_targets/model_batches/
# model_runs/library_state + 当前指针；0039 已删除旧目录/发布/快照/发行/审查表）。
# clay_models/clay_model_revisions 仍保留给生成内部；非 Clay 备份直接拒绝（ops 2.0 不再支持
# 旧 assembly 备份）。0037 之前的备份不查询不存在的模型库表，跳过模型库域对账并记录原因。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

TARGET=""; YES=0; KEEP=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --backup) TARGET="${2:?}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --keep) KEEP=1; shift ;;
    -h|--help) echo "用法：bash restore-check.sh --backup <目录> --yes [--keep]"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
[ "$YES" -eq 1 ] || die "隔离恢复演练需显式 --yes"
[ -n "$TARGET" ] || die "必须指定 --backup <目录>（本地备份已移除，由 ops drill 从 OSS 下载后传入）"
[ -d "$TARGET" ] || die "备份目录不存在：$TARGET"
require_file "$TARGET/db.dump"
TMP_MEDIA=$(mktemp -d "${TMPDIR:-/tmp}/guiwei-restore-media.XXXXXX")
TMP_MEDIA_DEFAULT=1
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DB="guiwei_restore_${STAMP}"
START_TS=$(date +%s)
FAIL=0
cleanup() {
  if [ "$KEEP" -eq 0 ]; then
    compose exec -T postgres psql -U guiwei -d postgres -c "DROP DATABASE IF EXISTS \"$DB\"" >/dev/null 2>&1 || true
    [ "$TMP_MEDIA_DEFAULT" -eq 1 ] && rm -rf "$TMP_MEDIA"
  else
    log "保留隔离资源：db=$DB media=$TMP_MEDIA"
  fi
}
trap cleanup EXIT
log "开始隔离恢复：$TARGET → db=$DB media=$TMP_MEDIA"

# 1) 创建隔离库
if [ "$(compose exec -T postgres psql -U guiwei -d postgres -tAc "select count(*) from pg_database where datname='$DB'" | tr -d '[:space:]')" != "0" ]; then
  die "隔离库已存在：$DB"
fi
compose exec -T postgres psql -U guiwei -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$DB\"" >/dev/null
log "1/5 已创建隔离库"

# 2) 恢复 DB
if compose exec -T postgres pg_restore -U guiwei -d "$DB" --no-owner --no-privileges < "$TARGET/db.dump" 2>/tmp/guiwei-restore-pg.err; then
  log "2/5 数据库恢复完成"
else
  log "FAIL 数据库恢复"; tail -10 /tmp/guiwei-restore-pg.err; FAIL=1
fi

# 3) 校验计数（与 metadata 对比）
cnt() { compose exec -T postgres psql -U guiwei -d "$DB" -tAc "select count(*) from \"$1\";" 2>/dev/null | tr -d '[:space:]'; }
scalar() { compose exec -T postgres psql -U guiwei -d "$DB" -tAc "$1" 2>/dev/null | tr -d '[:space:]'; }
get_meta() { awk -F= -v k="$1" '$1==k {sub(/^[^=]*=/,""); print; exit}' "$TARGET/metadata.env" 2>/dev/null; }
# 依次尝试多个键名（新键优先、旧键回退），返回首个非空值。
meta_first() {
  local k v
  for k in "$@"; do
    v=$(get_meta "$k")
    [ -n "$v" ] && { printf '%s' "$v"; return 0; }
  done
  return 0
}
check_eq() {
  local label="$1" actual="$2" expect="$3"
  if [ -z "$expect" ]; then log "WARN  $label 无期望值（actual=$actual）"; return; fi
  if [ "$actual" = "$expect" ]; then log "PASS  $label=$actual"; else log "FAIL  $label actual=$actual expect=$expect"; FAIL=1; fi
}
check_ge() {
  local label="$1" actual="$2" expect="$3"
  if [ -z "$expect" ]; then log "WARN  $label 无期望值（actual=$actual）"; return; fi
  if [ "$actual" -ge "$expect" ] 2>/dev/null; then log "PASS  $label=$actual（≥ $expect）"; else log "FAIL  $label actual=$actual expect≥$expect"; FAIL=1; fi
}
# 表存在才计数：恢复 0037 之前的备份时模型库表不存在，按 0 处理并在对账中跳过缺失域。
cnt_or_zero() {
  local table="$1" exists
  exists=$(scalar "select case when to_regclass('public.$table') is null then 0 else 1 end")
  if [ "$exists" = "1" ]; then cnt "$table"; else printf '0'; fi
}
SM=$(cnt schema_migrations)
SM_MAX=$(scalar "select coalesce(max(version),'none') from schema_migrations")
# 备份创建时刻：宽限型不变量（04 lifecycle）按快照时刻评估，避免旧备份把“快照后自然到期”误判为漂移。
BACKUP_CREATED_RAW=$(get_meta created_at_utc)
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
COUNTS_LINE=""
if ! db_table_exists "$DB" clay_models; then
  die "恢复库不是 Clay schema（clay_models 缺失）；ops 2.0 不再支持旧 assembly 备份"
fi
MODEL_LIBRARY_PRESENT=0
if db_table_exists "$DB" models; then
  MODEL_LIBRARY_PRESENT=1
else
  log "WARN  恢复库 schema 早于 0037（无 models 表）：跳过模型库计数/对账，由对应旧版控制面校验"
fi
# 模型库 schema：当前模型身份/修订/工作台与环境状态；clay_* 仅保留生成内部表计数。
if [ -z "$(meta_first clay_models_db)" ]; then
  log "FAIL  恢复库是 Clay 结构但备份 metadata 无 clay_* 计数（备份与代码版本不匹配）"; FAIL=1
fi
  CM=$(cnt clay_models)
  CR=$(cnt clay_model_revisions)
  MODELS=$(cnt_or_zero models)
  MODEL_REVISIONS=$(cnt_or_zero model_revisions)
  MODEL_TARGETS=$(cnt_or_zero model_targets)
  MODEL_BATCHES=$(cnt_or_zero model_batches)
  MODEL_RUNS=$(cnt_or_zero model_runs)
  LIBRARY_STATE=$(cnt_or_zero library_state)
  # 模型库表存在才查询（直接 CASE + 子查询仍会在解析期引用缺失表，必须分支执行）。
  if [ "$MODEL_LIBRARY_PRESENT" -eq 1 ]; then
    SYSPUB=$(scalar "select count(*) from models where scope='system' and current_revision_digest is not null")
  else
    SYSPUB=0
  fi
  CP=$(cnt catalog_products)
  US=$(cnt users)
  FA=$(cnt families)
  IT=$(cnt items)
  COUNTS_LINE="schema_migrations=$SM clay_models=$CM clay_model_revisions=$CR models=$MODELS model_revisions=$MODEL_REVISIONS model_targets=$MODEL_TARGETS model_batches=$MODEL_BATCHES model_runs=$MODEL_RUNS library_state=$LIBRARY_STATE system_models=$SYSPUB catalog_products=$CP users=$US families=$FA items=$IT"
  log "3/5 计数（模型库）：schema_migrations=$SM clay_models=$CM clay_model_revisions=$CR models=$MODELS model_revisions=$MODEL_REVISIONS model_targets=$MODEL_TARGETS model_batches=$MODEL_BATCHES model_runs=$MODEL_RUNS library_state=$LIBRARY_STATE system_models=$SYSPUB catalog_products=$CP users=$US families=$FA items=$IT"
  check_eq clay_models "$CM" "$(meta_first clay_models_db model_documents_db)"
  check_eq clay_model_revisions "$CR" "$(get_meta clay_model_revisions_db)"
  check_eq models "$MODELS" "$(get_meta models_db)"
  check_eq model_revisions "$MODEL_REVISIONS" "$(get_meta model_revisions_db)"
  check_eq model_targets "$MODEL_TARGETS" "$(get_meta model_targets_db)"
  check_eq model_batches "$MODEL_BATCHES" "$(get_meta model_batches_db)"
  check_eq model_runs "$MODEL_RUNS" "$(get_meta model_runs_db)"
  check_eq library_state "$LIBRARY_STATE" "$(get_meta library_state_db)"
  # system_models 口径在 0037 从旧目录条目改为 models 当前指针；旧 schema 备份的旧口径
  # 计数无法用新表复核，跳过比较并记录（模型库表存在时才按当前口径校验）。
  if [ "$MODEL_LIBRARY_PRESENT" -eq 1 ]; then
    check_eq system_models "$SYSPUB" "$(get_meta system_models_db)"
  else
    log "WARN  system_models 跳过：恢复库 schema 早于 0037（旧口径计数不可复核）"
  fi
  check_eq catalog_products "$CP" "$(get_meta catalog_products_db)"
  check_eq users "$US" "$(get_meta users_db)"
  check_eq families "$FA" "$(get_meta families_db)"
  check_eq schema_migrations "$SM" "$(get_meta schema_migrations_count)"
  # 种子模型数：clay_models 应 ≥ 内容库期望（家庭模型可能存在，故用 ≥）。
  # seed 未知（旧备份/部署缺 clay-library dist）时只 WARN，不把 "unknown" 当数字比较导致演练假失败。
  EXPECT_SEED=$(get_meta clay_seed_models)
  if [ -n "$EXPECT_SEED" ]; then
    case "$EXPECT_SEED" in
      *[!0-9]*) log "WARN  clay_seed_models=$EXPECT_SEED 非数字（旧备份/部署缺 manifest），跳过 seed 下限断言" ;;
      *) check_ge clay_seed_models "$CM" "$EXPECT_SEED" ;;
    esac
  fi
  SMOKE_SQL="
select 'smoke_families='||count(*) from families;
select 'smoke_users='||count(*) from users;
select 'smoke_family_members='||count(*) from family_members;
select 'smoke_clay_models='||count(*) from clay_models;
select 'smoke_clay_model_revisions='||count(*) from clay_model_revisions;
select 'smoke_products='||count(*) from catalog_products;
select 'smoke_items='||count(*) from items;
"
  # 模型库表（0037+）存在才纳入 smoke；0037 之前的备份不查询不存在对象。
  if [ "$MODEL_LIBRARY_PRESENT" -eq 1 ]; then
    SMOKE_SQL="${SMOKE_SQL}
select 'smoke_models='||count(*) from models;
select 'smoke_model_revisions='||count(*) from model_revisions;
select 'smoke_model_targets='||count(*) from model_targets;
select 'smoke_model_runs='||count(*) from model_runs;
select 'smoke_system_models='||count(*) from models where scope='system' and current_revision_digest is not null;
"
  fi
# 4) 静态/业务 smoke（恢复库只读查询）
if compose exec -T postgres psql -U guiwei -d "$DB" -v ON_ERROR_STOP=1 -tAc "$SMOKE_SQL" \
  >/tmp/guiwei-restore-smoke.out 2>&1; then
  log "4/5 业务 smoke 通过"; sed 's/^/       /' /tmp/guiwei-restore-smoke.out
else
  log "FAIL 业务 smoke"; tail -10 /tmp/guiwei-restore-smoke.out; FAIL=1
fi

# 5) 媒体恢复与计数
if [ -f "$TARGET/media.tgz" ]; then
  tar -xzf "$TARGET/media.tgz" -C "$TMP_MEDIA"
  MEDIA_ACTUAL=$(find "$TMP_MEDIA" -type f | wc -l | tr -d '[:space:]')
  MEDIA_EXPECT=$(get_meta media_file_count)
  if [ -n "$MEDIA_EXPECT" ]; then check_eq media_files "$MEDIA_ACTUAL" "$MEDIA_EXPECT"; else log "WARN  media 无期望值 actual=$MEDIA_ACTUAL"; fi
else
  log "WARN  无 media.tgz"
fi


# 6) 恢复后只读对账（安装态 sql/reconcile，dev 回退仓库）：0 差异 PASS；差异/执行失败 FAIL。
# pre-0028 备份（恢复库无 public.codes）跳过 07a–07g 并记录原因，不算失败。
RECONCILE_SQL_DIR="${GUIWEI_RECONCILE_SQL_DIR:-$APP/infra/prod/sql/reconcile}"
REPAIR_SQL_DIR="${GUIWEI_REPAIR_SQL_DIR:-$APP/infra/prod/sql/repair}"
if [ ! -d "$RECONCILE_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/reconcile" ]; then
  RECONCILE_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/reconcile"
fi
if [ ! -d "$REPAIR_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/repair" ]; then
  REPAIR_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/repair"
fi
RECONCILE_FILES_N=0
RECONCILE_DIFFS=0
RECONCILE_SKIP=""
# fail-closed：固定清单 13 reconcile + 3 repair，缺任一/多余任一都判 FAIL，不执行部分检查冒充通过。
if ! ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"; then
  log "FAIL  恢复对账：SQL 文件不完整（期望 13 reconcile + 3 repair）：$OPS_LABEL_SQL_PROBLEM"
  RECONCILE_SKIP="incomplete-sql"
  FAIL=1
elif [ "$MODEL_LIBRARY_PRESENT" -eq 0 ]; then
  # 当前 reconcile 已按 0039 后 schema 编写；0037 之前 schema 的备份不查询不存在对象，
  # 记录跳过原因（与 pre-0028/pre-0024 跳过口径一致），不把“旧备份”冒充为 0 差异。
  RECONCILE_SKIP="model-library(pre-0037)"
  log "WARN  恢复对账跳过：备份 schema 早于 0037（无 models 表），需由对应旧版控制面校验"
else
  codes_present=$(compose exec -T postgres psql -U guiwei -d "$DB" -tAc \
    "select to_regclass('public.codes') is not null" 2>/dev/null | tr -d '[:space:]' || true)
  RECONCILE_LIST=()
  # 版本门控：<0028 无标签域（07 组）；<0024 无 auth_pair_requests（04/05 引用该表）。
  # 更早 schema 的备份超出对账支持范围时显式跳过并记录原因，而不是 SQL 执行失败。
  PRE_0028=0
  PRE_0024=0
  [ "$codes_present" != "t" ] && PRE_0028=1
  if [ -n "$SM_MAX" ] && [ "$SM_MAX" != "none" ] && [ "$SM_MAX" -lt 24 ] 2>/dev/null; then
    PRE_0024=1
  fi
  for sql_name in "${OPS_LABEL_RECONCILE_SQL_EXPECTED[@]}"; do
    if [ "$PRE_0028" -eq 1 ] && [ "${sql_name#07}" != "$sql_name" ]; then
      continue
    fi
    if [ "$PRE_0024" -eq 1 ] && { [ "$sql_name" = "04_lifecycle.sql" ] || [ "$sql_name" = "05_unique.sql" ]; }; then
      continue
    fi
    RECONCILE_LIST+=("$RECONCILE_SQL_DIR/$sql_name")
  done
  RECONCILE_FILES_N=${#RECONCILE_LIST[@]}
  if [ "$PRE_0028" -eq 1 ]; then RECONCILE_SKIP="label-domain(pre-0028)"; fi
  if [ "$PRE_0024" -eq 1 ]; then RECONCILE_SKIP="${RECONCILE_SKIP:+$RECONCILE_SKIP; }lifecycle-and-unique(pre-0024)"; fi
  if [ "$RECONCILE_FILES_N" -eq 0 ]; then
    log "FAIL  恢复对账：对账 SQL 列表为空（$RECONCILE_SQL_DIR）"; FAIL=1
  elif reconcile_output=$(cat "${RECONCILE_LIST[@]}" \
      | PGOPTIONS='-c statement_timeout=30000 -c lock_timeout=5000' \
        compose exec -T postgres psql -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 -U guiwei -d "$DB" -f - \
        2>/tmp/guiwei-restore-reconcile.err); then
    if [ -n "$reconcile_output" ]; then
      RECONCILE_DIFFS=$(printf '%s\n' "$reconcile_output" | grep -c . || true)
      log "FAIL  恢复对账：$RECONCILE_DIFFS 项差异"; printf '%s\n' "$reconcile_output" | sed 's/^/       /'
      FAIL=1
    else
      log "6/6 恢复对账通过（$RECONCILE_FILES_N 个文件，0 差异；SQL 13+3 齐全${RECONCILE_SKIP:+；跳过 $RECONCILE_SKIP}）"
    fi
  else
    log "FAIL  恢复对账执行失败：$(tail -1 /tmp/guiwei-restore-reconcile.err | cut -c1-200)"; FAIL=1
  fi
fi
echo "RESTORE_RECONCILE files=$RECONCILE_FILES_N diffs=$RECONCILE_DIFFS skipped=${RECONCILE_SKIP:-none}"

# 机器可读计数行（供 ops drill 写入 lastDrill 的 counts）。
echo "RESTORE_COUNTS ${COUNTS_LINE} media_files=${MEDIA_ACTUAL:-0}"
echo "RESTORE_REFERENCE_TIME=${RECONCILE_REFERENCE_TIME:-now}"

END_TS=$(date +%s)
RTO=$((END_TS - START_TS))
log "5/5 完成：RTO=${RTO}s（恢复开始到校验结束）"
if [ "$FAIL" -eq 0 ]; then
  log "RESULT PASS  backup=$TARGET db=$DB rto=${RTO}s"
  echo "RESTORE_CHECK_OK=$TARGET RTO_SECONDS=$RTO"
else
  log "RESULT FAIL  backup=$TARGET"
  echo "RESTORE_CHECK_FAIL=$TARGET"
  exit 4
fi
