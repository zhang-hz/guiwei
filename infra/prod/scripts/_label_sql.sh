#!/usr/bin/env bash
# 数据域 SQL 执行面的安装清单与完整性断言（宿主 ops 公共库，供 doctor/drill/restore/db-repair 共用）。
#
# 职责：固定列出控制面必须安装的 13 个 reconcile SQL（01–06 + 07a–07g，标签域）与 3 个 repair
# SQL（补码 + 既有漂移修复），并提供「目录存在且文件集合完全一致」的校验函数；调用方据此
# fail-closed，避免只按 glob 收集导致「缺一个文件仍报 0 违规」的假通过。
#
# 边界：只做本地文件名清单校验；不连数据库、不解析环境、不执行 SQL、不写文件。
# 依赖方向：bash 内建与 coreutils；被 `_lib.sh` source，禁止反向 source 其它 ops 脚本。
#
# 关键不变量：
# - 清单必须与 `scripts/ci/release-control-plane.mjs` 的 SQL 打包范围一致（13 reconcile + 3 repair）；
# - 缺失或多余任一文件都返回非 0，并把差异写入 `OPS_LABEL_SQL_PROBLEM`（人类可读）；
# - 只检查文件名，不读文件内容/SHA（内容完整性由发布产物 SHA256SUMS/清单校验负责）。

# reconcile SQL 固定清单（顺序 = 执行顺序；与设计 §6.8 的 13 条不变量一一对应）。
OPS_LABEL_RECONCILE_SQL_EXPECTED=(
  01_references.sql
  02_state.sql
  03_derived.sql
  04_lifecycle.sql
  05_unique.sql
  06_values.sql
  07a_code_format.sql
  07b_bindings.sql
  07c_entity_coverage.sql
  07d_retired.sql
  07e_namespace.sql
  07f_templates.sql
  07g_prints.sql
)

# 受控修复 SQL 固定清单（补码 + 既有漂移修复；`ops labels-backfill`/`ops db-repair` 执行面）。
OPS_LABEL_REPAIR_SQL_EXPECTED=(
  backfill_label_codes.sql
  repair_expired_rows.sql
  repair_file_refs_orphans.sql
)

# 最近一次校验的差异说明（空 = 通过）；调用方用于拼接 ERROR/WARN 文案。
OPS_LABEL_SQL_PROBLEM=""

# 判断数组是否包含指定字符串。
#
# @param $1 待查找值。
# @param $2... 候选集合。
# @returns 0 命中；1 未命中。
_ops_label_sql_contains() {
  local needle="$1"
  shift
  local candidate
  for candidate in "$@"; do
    [ "$candidate" = "$needle" ] && return 0
  done
  return 1
}

# 校验单个 SQL 目录：期望文件齐全且无多余编号文件。
#
# @param $1 目录路径。
# @param $2 目录显示名（reconcile/repair）。
# @param $3... 期望文件名。
# @returns 0 完整；1 目录缺失/文件缺失/存在多余文件。
_ops_label_sql_check_dir() {
  local directory="$1"
  local label="$2"
  shift 2
  local expected=("$@")
  local name found
  if [ ! -d "$directory" ]; then
    OPS_LABEL_SQL_PROBLEM="${OPS_LABEL_SQL_PROBLEM}缺少 $label 目录（$directory）；"
    return 1
  fi
  local failed=0
  for name in "${expected[@]}"; do
    if [ ! -f "$directory/$name" ]; then
      OPS_LABEL_SQL_PROBLEM="${OPS_LABEL_SQL_PROBLEM}缺少 $label/$name；"
      failed=1
    fi
  done
  for found in "$directory"/*.sql; do
    [ -e "$found" ] || continue
    name=$(basename "$found")
    if ! _ops_label_sql_contains "$name" "${expected[@]}"; then
      OPS_LABEL_SQL_PROBLEM="${OPS_LABEL_SQL_PROBLEM}多余 $label/$name；"
      failed=1
    fi
  done
  return "$failed"
}

# 校验 reconcile 与 repair 两个 SQL 目录的安装完整性（13 + 3）。
#
# @param $1 reconcile SQL 目录。
# @param $2 repair SQL 目录。
# @returns 0 齐全；1 任一缺失/多余（差异写入 OPS_LABEL_SQL_PROBLEM）。
ops_label_sql_verify() {
  OPS_LABEL_SQL_PROBLEM=""
  local reconcile_dir="$1"
  local repair_dir="$2"
  local failed=0
  _ops_label_sql_check_dir "$reconcile_dir" reconcile "${OPS_LABEL_RECONCILE_SQL_EXPECTED[@]}" || failed=1
  _ops_label_sql_check_dir "$repair_dir" repair "${OPS_LABEL_REPAIR_SQL_EXPECTED[@]}" || failed=1
  return "$failed"
}
