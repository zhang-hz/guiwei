#!/usr/bin/env bash
# 隔离本地归档的一次性恢复执行器：用独立 PostgreSQL 容器恢复归档并做只读对账。
#
# 职责：校验归档 → 启动一次性 PostgreSQL（与当前 postgres 服务同镜像，独立容器/数据卷/
# 网络命名空间）→ 恢复 `db.dump` 到临时实例 → 校验迁移版本、关键表行数与媒体文件数 →
# 记录 RTO → 删除容器、数据卷与临时媒体目录；`--keep` 时保留供人工检查。
#
# 边界：不连接、不写入 live 数据库；不恢复媒体到 `$ROOT/data`；不访问 OSS/CDN/网络；
# 不修改 live 容器、卷、站点或证书。只接受完整校验通过的隔离本地归档。
#
# 依赖方向：`_env.sh` → `_lib.sh` → `_local-archive.sh` → 本脚本；由 `ops-drill.sh` 与
# `ops-restore.sh`（dev 隔离预演）调用，不直接被公开命令分派。
#
# 关键不变量：
# - 一次性实例使用 `--network none`，容器名/卷名含时间戳与 PID，结束后必须无残留；
# - 恢复目标使用实例内 `postgres` 数据库，不创建指向 live 数据库的连接；
# - 校验失败返回非零且不输出成功标记；成功时输出机器可读的 RTO 与计数行；
# - 默认清理全部隔离资源；`--keep` 只用于人工排障，输出保留对象名称。
#
# 用法：local-archive-restore.sh --archive <目录> --mode drill|restore --yes [--keep] [--timeout 900]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
# shellcheck source=_local-archive.sh
source "$SCRIPT_DIR/_local-archive.sh"
needs_root

ARCHIVE=""
MODE="drill"
YES=0
KEEP=0
TIMEOUT=900
while [ "$#" -gt 0 ]; do
  case "$1" in
    --archive) ARCHIVE="${2:?}"; shift 2 ;;
    --mode) MODE="${2:?}"; shift 2 ;;
    --yes) YES=1; shift ;;
    --keep) KEEP=1; shift ;;
    --timeout) TIMEOUT="${2:?}"; shift 2 ;;
    -h|--help) sed -n '2,28p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "未知参数：$1" ;;
  esac
done
[ "$YES" -eq 1 ] || die "隔离恢复需显式 --yes"
case "$MODE" in drill|restore) : ;; *) die "--mode 必须是 drill 或 restore" ;; esac
[ -n "$ARCHIVE" ] && [ -d "$ARCHIVE" ] || die "归档目录不存在：${ARCHIVE:-<空>}"
case "$TIMEOUT" in ''|*[!0-9]*) die "--timeout 必须是非负整数" ;; esac
[ "$TIMEOUT" -ge 30 ] || TIMEOUT=30

ARCHIVE_ID=$(basename "$ARCHIVE")
local_archive_valid_id "$ARCHIVE_ID" || die "归档目录名不合法：$ARCHIVE_ID"
local_archive_verify "$ARCHIVE" || die "归档校验失败，拒绝恢复：$ARCHIVE"

# 与 live postgres 使用同一镜像，确保恢复目标与源数据库版本/扩展能力一致。
POSTGRES_CID=$(compose ps -q postgres 2>/dev/null | head -1 || true)
[ -n "$POSTGRES_CID" ] || die "无法定位 postgres 容器"
POSTGRES_IMAGE=$(docker inspect --format '{{.Config.Image}}' "$POSTGRES_CID" 2>/dev/null || true)
[ -n "$POSTGRES_IMAGE" ] || die "无法读取 postgres 镜像"
docker image inspect "$POSTGRES_IMAGE" >/dev/null 2>&1 || die_prereq "本机缺少 postgres 镜像：$POSTGRES_IMAGE"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
RUN_ID="local-restore-$STAMP-$$"
NAME="guiwei-${MODE}-${STAMP}-$$"
VOLUME="${NAME}-data"
TMP_MEDIA=$(mktemp -d "${TMPDIR:-/var/tmp}/guiwei-restore-media.XXXXXX")
START_TS=$(date +%s)
FINISHED=0
CONTAINER_CREATED=0
VOLUME_CREATED=0
COUNT_LINE=""

cleanup_resources() {
  local residue=0
  if [ "$KEEP" -eq 1 ] && [ "$FINISHED" -eq 0 ]; then
    log "保留隔离资源供检查：container=$NAME volume=$VOLUME media=$TMP_MEDIA"
    return 0
  fi
  if [ "$CONTAINER_CREATED" -eq 1 ]; then
    docker rm -f "$NAME" >/dev/null 2>&1 || true
  fi
  if [ "$VOLUME_CREATED" -eq 1 ]; then
    docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_MEDIA"
  if docker container inspect "$NAME" >/dev/null 2>&1; then residue=1; fi
  if docker volume inspect "$VOLUME" >/dev/null 2>&1; then residue=1; fi
  FINISHED=1
  if [ "$residue" -eq 0 ]; then
    log "隔离资源已清理：container=$NAME volume=$VOLUME media=removed"
    echo "LOCAL_RESTORE_CLEANUP=ok"
  else
    log "FAIL  隔离资源仍有残留：container=$NAME volume=$VOLUME"
    echo "LOCAL_RESTORE_CLEANUP=failed"
    return 1
  fi
}
on_exit() {
  local rc=$?
  trap - EXIT
  if [ "$FINISHED" -eq 0 ]; then
    cleanup_resources >/dev/null 2>&1 || true
  fi
  exit "$rc"
}
trap on_exit EXIT

log "启动一次性 PostgreSQL：image=$POSTGRES_IMAGE name=$NAME archive=$ARCHIVE_ID mode=$MODE"
docker run -d \
  --name "$NAME" \
  --label "guiwei.ops.isolated-restore=$RUN_ID" \
  --network none \
  --env POSTGRES_HOST_AUTH_METHOD=trust \
  --env POSTGRES_DB=postgres \
  --volume "$VOLUME:/var/lib/postgresql/data" \
  "$POSTGRES_IMAGE" >/dev/null
CONTAINER_CREATED=1
VOLUME_CREATED=1

READY=0
for _ in $(seq 1 "$TIMEOUT"); do
  if docker exec "$NAME" pg_isready -U postgres -d postgres >/dev/null 2>&1; then READY=1; break; fi
  if [ "$(docker inspect --format '{{.State.Running}}' "$NAME" 2>/dev/null || true)" != "true" ]; then break; fi
  sleep 1
done
[ "$READY" -eq 1 ] || die "一次性 PostgreSQL 未在 ${TIMEOUT}s 内就绪（container=$NAME）"

RESTORE_START=$(date +%s)
log "恢复数据库到一次性实例（不回写 live 数据库）"
if ! docker exec -i "$NAME" pg_restore -U postgres -d postgres --no-owner --no-privileges \
  --exit-on-error --single-transaction < "$ARCHIVE/db.dump" >/dev/null; then
  die "pg_restore 恢复到一次性实例失败"
fi
RESTORE_SECONDS=$(( $(date +%s) - RESTORE_START ))

psql_value() { docker exec "$NAME" psql -U postgres -d postgres -tAc "$1" 2>/dev/null | tr -d '[:space:]'; }
psql_line() { docker exec "$NAME" psql -U postgres -d postgres -tAc "$1" 2>/dev/null | tr -d '\r' | tr '\n' ' ' | sed -E 's/[[:space:]]+$//'; }
for table in schema_migrations users families items clay_models; do
  exists=$(psql_value "select to_regclass('public.$table') is not null")
  [ "$exists" = "t" ] || die "恢复库缺少关键表：$table"
done
# 模型库表（0037+）不列为必需表：部署前备份可能来自 0037 之前的 schema；存在时才比较计数与对账。
MODEL_LIBRARY_PRESENT=0
if [ "$(psql_value "select to_regclass('public.models') is not null")" = "t" ]; then
  MODEL_LIBRARY_PRESENT=1
fi

SM_ROW=$(psql_value "select coalesce(max(version),'none') || '|' || count(*) from schema_migrations")
SM_MAX=${SM_ROW%%|*}
SM_COUNT=${SM_ROW##*|}
EXPECT_MAX=$(local_archive_meta "$ARCHIVE" schema_max_version)
EXPECT_COUNT=$(local_archive_meta "$ARCHIVE" schema_migrations_count)
[ -n "$SM_MAX" ] && [ -n "$SM_COUNT" ] || die "无法读取恢复库迁移版本"
[ "$SM_MAX" = "$EXPECT_MAX" ] || die "迁移版本不一致：actual=$SM_MAX expect=$EXPECT_MAX"
[ "$SM_COUNT" = "$EXPECT_COUNT" ] || die "迁移记录数不一致：actual=$SM_COUNT expect=$EXPECT_COUNT"

check_count() {
  local table="$1" meta="$2" expected actual
  expected=$(local_archive_meta "$ARCHIVE" "$meta")
  [ -n "$expected" ] || return 0
  actual=$(psql_value "select count(*) from \"$table\"")
  [ "$actual" = "$expected" ] || die "关键表行数不一致：$table actual=$actual expect=$expected"
}
# 表存在才比较：旧 schema 归档没有模型库表，metadata 中对应计数为 0。
psql_count_if_exists() {
  local table="$1" exists
  exists=$(psql_value "select to_regclass('public.$table') is not null")
  if [ "$exists" = "t" ]; then psql_value "select count(*) from \"$table\""; else printf '0'; fi
}
check_count_if_exists() {
  local table="$1" meta="$2" expected actual
  expected=$(local_archive_meta "$ARCHIVE" "$meta")
  [ -n "$expected" ] || return 0
  actual=$(psql_count_if_exists "$table")
  [ "$actual" = "$expected" ] || die "关键表行数不一致：$table actual=$actual expect=$expected"
}
check_count users users_db
check_count families families_db
check_count items items_db
check_count clay_models clay_models_db
check_count_if_exists clay_model_revisions clay_model_revisions_db
check_count_if_exists models models_db
check_count_if_exists model_revisions model_revisions_db
check_count_if_exists model_targets model_targets_db
check_count_if_exists model_batches model_batches_db
check_count_if_exists model_runs model_runs_db
check_count_if_exists library_state library_state_db

MEDIA_ACTUAL=0
if [ -s "$ARCHIVE/media.tgz" ]; then
  tar -xzf "$ARCHIVE/media.tgz" -C "$TMP_MEDIA"
  MEDIA_ACTUAL=$(find "$TMP_MEDIA" -type f | wc -l | tr -d '[:space:]')
fi
MEDIA_EXPECT=$(local_archive_meta "$ARCHIVE" media_file_count)
if [ -n "$MEDIA_EXPECT" ]; then
  [ "$MEDIA_ACTUAL" = "$MEDIA_EXPECT" ] || die "媒体文件数不一致：actual=$MEDIA_ACTUAL expect=$MEDIA_EXPECT"
fi


# 恢复后只读对账（安装态 sql/reconcile，dev 回退仓库）：0 差异 PASS；差异/执行失败 FAIL。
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
# fail-closed：固定清单 13 reconcile + 3 repair，缺任一/多余都拒绝，不执行部分检查冒充通过。
if ! ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"; then
  die "恢复对账 SQL 不完整（期望 13 reconcile + 3 repair）：$OPS_LABEL_SQL_PROBLEM"
fi
if [ "$MODEL_LIBRARY_PRESENT" -eq 0 ]; then
  # 0037 之前 schema 的归档（部署前备份）缺少模型库表；当前 reconcile 已按 0039 后 schema 编写，
  # 不查询不存在对象，记录跳过原因并交由旧版控制面校验（与 pre-0028/pre-0024 跳过口径一致）。
  log "WARN  恢复库 schema 早于 0037（无 models 表）：跳过模型库域只读对账（skipped=model-library(pre-0037)）"
  RECONCILE_SKIP="model-library(pre-0037)"
else
codes_present=$(psql_value "select to_regclass('public.codes') is not null")
# 备份创建时刻：宽限型不变量（04 lifecycle）按快照时刻评估，避免旧备份把“快照后自然到期”误判为漂移。
ARCHIVE_CREATED_RAW=$(local_archive_meta "$ARCHIVE" created_at_utc)
RECONCILE_REFERENCE_TIME=""
if [ -n "$ARCHIVE_CREATED_RAW" ]; then
  RECONCILE_REFERENCE_TIME=$(python3 - "$ARCHIVE_CREATED_RAW" <<'PY'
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
RECONCILE_LIST=()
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
[ "$PRE_0028" -eq 1 ] && RECONCILE_SKIP="label-domain(pre-0028)"
if [ "$PRE_0024" -eq 1 ]; then RECONCILE_SKIP="${RECONCILE_SKIP:+$RECONCILE_SKIP; }lifecycle-and-unique(pre-0024)"; fi
if [ "$RECONCILE_FILES_N" -eq 0 ]; then
  die "恢复对账列表为空（$RECONCILE_SQL_DIR）"
fi
if reconcile_output=$(cat "${RECONCILE_LIST[@]}" \
    | docker exec -i "$NAME" env PGOPTIONS='-c statement_timeout=30000 -c lock_timeout=5000' \
      psql -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 \
      -c "SET guiwei.reconcile_reference_time = '${RECONCILE_REFERENCE_TIME}'" \
      -U postgres -d postgres -f - \
      2>/tmp/guiwei-local-reconcile.err); then
  if [ -n "$reconcile_output" ]; then
    RECONCILE_DIFFS=$(printf '%s\n' "$reconcile_output" | grep -c . || true)
    printf '%s\n' "$reconcile_output" | sed 's/^/      /'
    die "恢复对账发现 $RECONCILE_DIFFS 项差异"
  fi
  log "恢复对账通过：${RECONCILE_FILES_N} 个文件、0 差异；SQL 13+3 齐全${RECONCILE_SKIP:+；跳过 $RECONCILE_SKIP}"
else
  die "恢复对账执行失败：$(tail -1 /tmp/guiwei-local-reconcile.err | cut -c1-200)"
fi
fi

MODELS_COUNT=$(psql_count_if_exists models)
MODEL_REVISIONS_COUNT=$(psql_count_if_exists model_revisions)
COUNTS=$(psql_line "select 'users='||(select count(*) from users)||' families='||(select count(*) from families)||' items='||(select count(*) from items)||' clay_models='||(select count(*) from clay_models)||' models=${MODELS_COUNT}'||' model_revisions=${MODEL_REVISIONS_COUNT}'")
RTO_SECONDS=$(( $(date +%s) - START_TS ))
log "恢复校验通过：schema=${SM_MAX} migrations=${SM_COUNT} ${COUNTS} media=${MEDIA_ACTUAL} RTO=${RTO_SECONDS}s restore=${RESTORE_SECONDS}s"

# 显式清理后再输出成功标记；默认必须无残留。
if [ "$KEEP" -eq 1 ]; then
  FINISHED=1
  log "按 --keep 保留：container=$NAME volume=$VOLUME media=$TMP_MEDIA"
  echo "LOCAL_RESTORE_CLEANUP=kept"
else
  cleanup_resources || die "隔离资源清理失败，存在残留"
fi

echo "LOCAL_RESTORE_OK=1"
echo "LOCAL_RESTORE_RUN_ID=$RUN_ID"
echo "LOCAL_RESTORE_BACKUP_ID=$ARCHIVE_ID"
echo "LOCAL_RESTORE_RTO_SECONDS=$RTO_SECONDS"
echo "LOCAL_RESTORE_RESTORE_SECONDS=$RESTORE_SECONDS"
echo "LOCAL_RESTORE_COUNTS schema_migrations=$SM_COUNT schema_max=$SM_MAX $COUNTS media_files=$MEDIA_ACTUAL"
echo "LOCAL_RESTORE_RECONCILE files=$RECONCILE_FILES_N diffs=$RECONCILE_DIFFS skipped=${RECONCILE_SKIP:-none}"
echo "LOCAL_RESTORE_REFERENCE_TIME=${RECONCILE_REFERENCE_TIME:-now}"
