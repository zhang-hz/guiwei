#!/usr/bin/env bash
# 生产级测试环境数据库/媒体恢复（默认恢复到隔离目标，禁止误覆盖生产）。
#
# 用法：
#   bash restore.sh --dump <备份目录|db.dump> --target-db <隔离库名> [--media-target <目录>] --yes
# 危险操作：恢复生产库 guiwei 需额外 --allow-production；媒体覆盖生产目录需 --allow-production。
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

DUMP=""
TARGET_DB=""
MEDIA_TARGET=""
YES=0
ALLOW_PRODUCTION=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dump) DUMP="${2:?}"; shift 2 ;;
    --target-db) TARGET_DB="${2:?}"; shift 2 ;;
    --media-target) MEDIA_TARGET="${2:?}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --allow-production) ALLOW_PRODUCTION=1; shift ;;
    -h|--help)
      echo "用法：bash restore.sh --dump <备份目录|db.dump> --target-db <隔离库名> [--media-target <目录>] --yes [--allow-production]"
      exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done

[ "$YES" -eq 1 ] || die "恢复属危险操作，必须显式 --yes"
[ -n "$DUMP" ] || die "缺少 --dump（备份目录或 db.dump）"
[ -n "$TARGET_DB" ] || die "缺少 --target-db（建议隔离库名，如 guiwei_restore_20261110）"
printf '%s' "$TARGET_DB" | grep -qE '^[a-z][a-z0-9_]{2,62}$' || die "target-db 命名非法（小写字母/数字/下划线，3-63 位）"
if [ "$TARGET_DB" = "guiwei" ] && [ "$ALLOW_PRODUCTION" -ne 1 ]; then
  die "拒绝恢复到生产库 guiwei；隔离恢复请换目标库名，确认要覆盖生产请显式 --allow-production"
fi
if [ "$MEDIA_TARGET" = "$ROOT/data/files" ] && [ "$ALLOW_PRODUCTION" -ne 1 ]; then
  die "拒绝覆盖生产媒体目录；请给隔离目录，确认覆盖生产请显式 --allow-production"
fi

if [ -d "$DUMP" ]; then
  DUMP_FILE="$DUMP/db.dump"
  MEDIA_ARCHIVE="$DUMP/media.tgz"
else
  DUMP_FILE="$DUMP"
  MEDIA_ARCHIVE=""
fi
require_file "$DUMP_FILE"

log "目标数据库：$TARGET_DB（隔离库；不会影响生产库，除非 --allow-production）"
log "恢复 dump：$DUMP_FILE"

# 1) 目标库处理：隔离目标必须不存在；生产库覆盖是显式灾难恢复路径，保留现有库并用
#    pg_restore --clean --if-exists 重建备份内对象，避免把“目标库已存在”误判为不可恢复。
EXISTS=$(compose exec -T postgres psql -U guiwei -d postgres -tAc "select count(*) from pg_database where datname='$TARGET_DB'" | tr -d '[:space:]')
PG_RESTORE_ARGS=(--no-owner --no-privileges --exit-on-error)
if [ "$TARGET_DB" = "guiwei" ] && [ "$ALLOW_PRODUCTION" -eq 1 ]; then
  if [ "$EXISTS" = "0" ]; then
    compose exec -T postgres psql -U guiwei -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$TARGET_DB\"" >/dev/null
    log "已创建生产数据库 $TARGET_DB（目标库原本不存在）"
  else
    log "目标库 $TARGET_DB 已存在；生产覆盖使用 pg_restore --clean --if-exists"
    PG_RESTORE_ARGS+=(--clean --if-exists)
  fi
else
  [ "$EXISTS" = "0" ] || die "目标数据库已存在：$TARGET_DB（隔离恢复请换名；生产覆盖需 --allow-production）"
  compose exec -T postgres psql -U guiwei -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$TARGET_DB\"" >/dev/null
  log "已创建数据库 $TARGET_DB"
fi

# 2) 恢复数据库
compose exec -T postgres pg_restore -U guiwei -d "$TARGET_DB" "${PG_RESTORE_ARGS[@]}" < "$DUMP_FILE"
log "数据库恢复完成"

# 3) 验收 SQL（行数/迁移/关键表）
log "恢复验收："
compose exec -T postgres psql -U guiwei -d "$TARGET_DB" -tAc "
select 'schema_migrations=' || count(*) from schema_migrations;
select 'users=' || count(*) from users;
select 'families=' || count(*) from families;
select 'catalog_products=' || count(*) from catalog_products;
select 'current_migration=' || coalesce(max(version),'none') from schema_migrations;
" || die "恢复验收 SQL 失败"

# 4) 媒体恢复（仅显式给出目标时）
if [ -n "$MEDIA_TARGET" ]; then
  if [ -z "$MEDIA_ARCHIVE" ] && [ -d "$DUMP" ]; then MEDIA_ARCHIVE="$DUMP/media.tgz"; fi
  if [ -n "$MEDIA_ARCHIVE" ] && [ -f "$MEDIA_ARCHIVE" ]; then
    mkdir -p "$MEDIA_TARGET"
    tar -xzf "$MEDIA_ARCHIVE" -C "$MEDIA_TARGET"
    log "媒体恢复完成：$MEDIA_TARGET files=$(find "$MEDIA_TARGET" -type f | wc -l)"
  else
    log "WARN  未找到 media.tgz，跳过媒体恢复"
  fi
fi

log "恢复完成。注意：隔离库验证后可人工删除（DROP DATABASE \"$TARGET_DB\"）。"
