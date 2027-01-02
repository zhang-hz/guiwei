#!/usr/bin/env bash
# 回滚 schema 前向兼容判定（宿主 ops 公共库，供 rollback/deploy 自动回滚共用）。
#
# 职责：定义「旧应用镜像可在新 schema 上继续运行」的迁移白名单，并提供目标镜像迁移最新版本
# 与数据库当前/部署后版本之间的兼容判定纯函数。
#
# 边界：只做字符串/版本比较，不连数据库、不读文件、不写状态；数据库访问由调用方
# （`_lib.sh` 的 `ops_db_applied_migrations_since` 等）负责。
#
# 依赖方向：bash 内建；被 `_lib.sh` source，禁止反向 source 其它 ops 脚本。
#
# 关键不变量：
# - 白名单只允许 additive/非破坏性迁移（新增表/列/函数或替换触发器；旧应用可运行于新 schema）；
#   破坏性迁移不得加入，否则回滚会留下旧应用无法运行的 schema；
# - 目标镜像迁移最新 > 数据库版本 → `target-newer`（无法安全回退）；
# - 区间内存在未声明迁移 → `incompatible:<列表>`（fail-closed 拒绝回滚）；
# - 版本缺失/非法 → `unknown`（调用方按拒绝处理）。

# 允许「数据库 schema 新于目标镜像」时回滚的前向兼容迁移清单。
#
# 声明条件：该迁移相对上一版应用是 additive/非破坏性的（新增表/列/函数或替换触发器，
# 不删改旧应用依赖的表/列/约束语义），旧应用镜像可以在新 schema 上继续运行。新增迁移若
# 需要保留「回滚到上一 release」能力，必须在此声明并在设计文档写明兼容依据；破坏性迁移
# （DROP/RENAME/收紧约束/改变旧列语义）**不得**加入。
# 标签迁移 0047（模板统一到 60×40）、0048（清空打印历史）与 0050（新增 40×30 系统模板）
# 不在此清单：0048 为破坏性数据删除；0047/0050 虽只改数据，但旧应用无法解析新模板尺寸
# 或会误选 40×30 系统模板，回滚到旧 release 会破坏标签功能，门禁必须拒绝。
OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS=(0028 0029 0030)

# 判定「目标镜像迁移最新」对「数据库当前/部署后 schema」的兼容性。
#
# @param $1 目标镜像内迁移最新版本（四位数字符串）。
# @param $2 目标数据库版本（当前库或部署后 bundle 最新版本，四位数字符串）。
# @param $3 介于两者之间、将被应用/已应用的迁移版本（空格或逗号分隔；可空）。
# @returns 单行判定：
#   equal                       目标与库同版本，可回滚；
#   forward-compatible:<列表>   目标较旧，但区间内迁移均已声明前向兼容（可回滚，schema 不回退）；
#   target-newer                目标镜像要求比库更新的 schema（旧库上不能运行目标应用）；
#   incompatible:<列表>         区间内存在未声明前向兼容的迁移（拒绝回滚）；
#   unknown                     版本缺失/非法，fail-closed 由调用方拒绝。
ops_rollback_schema_verdict() {
  local target_latest="$1" db_current="$2" applied_versions="${3:-}"
  local version needed="" incompatible="" normalized
  case "$target_latest" in ''|*[!0-9]*) printf 'unknown\n'; return 0 ;; esac
  case "$db_current" in ''|*[!0-9]*) printf 'unknown\n'; return 0 ;; esac
  if [ "$target_latest" = "$db_current" ]; then
    printf 'equal\n'
    return 0
  fi
  if [ "$target_latest" \> "$db_current" ]; then
    printf 'target-newer\n'
    return 0
  fi
  normalized=$(printf '%s' "$applied_versions" | tr ',' ' ')
  for version in $normalized; do
    case "$version" in ''|*[!0-9]*) continue ;; esac
    [ "$version" \> "$target_latest" ] || continue
    case " ${OPS_ROLLBACK_FORWARD_COMPATIBLE_MIGRATIONS[*]} " in
      *" $version "*) needed="${needed}${needed:+ }$version" ;;
      *) incompatible="${incompatible}${incompatible:+ }$version" ;;
    esac
  done
  if [ -n "$incompatible" ]; then
    printf 'incompatible:%s\n' "$incompatible"
    return 0
  fi
  if [ -z "$needed" ]; then
    # 区间内没有任何已应用迁移：库与目标之间版本差无法证实（如版本号空洞），保守判 unknown。
    printf 'unknown\n'
    return 0
  fi
  printf 'forward-compatible:%s\n' "$needed"
}
