#!/usr/bin/env bash
# 归位 GUIWEI 恢复脚本（主机侧，空环境恢复与恢复演练）
#
# 职责：把 backup.sh 产出的 PostgreSQL 自定义格式转储与媒体归档恢复到目标库/目录，
# 做最小可验证校验（转储可读、表数量、schema_migrations、媒体文件数、随机表计数），输出耗时（RTO 参考）。
#
# 安全边界：
# - 正式恢复必须显式 --confirm；默认先检查目标库为空（public schema 无表），避免覆盖在线数据。
# - 恢复前要求 api/worker 不运行（调用方负责停写）：脚本会检查，除非 --skip-running-check。
# - 脚本不执行 docker compose down / down -v；不删除正式备份；只在容器 /tmp 临时放置转储，结束后清理。
# - 凭据只从仓库外 env 文件读取键名，不打印值。
#
# 用法：
#   restore.sh --dump /srv/example/backups/prod/backup-<ts>/db-*.dump --confirm
#   restore.sh --dump ... --media-archive ... --dry-run     # 只校验不写入
#   restore.sh --help
set -euo pipefail
umask 077

COMPOSE_FILE="${GUIWEI_COMPOSE_FILE:-/srv/example/infra/prod/docker-compose.yml}"
PG_SERVICE="${GUIWEI_PG_SERVICE:-postgres}"
DB_ENV_FILE="${GUIWEI_DB_ENV_FILE:-/srv/example/secrets/prod-db.env}"
MEDIA_ROOT="${GUIWEI_MEDIA_ROOT:-/srv/example/data/files}"
DUMP_FILE=""
MEDIA_ARCHIVE=""
DB_USER=""
DB_NAME=""
DRY_RUN=0
CONFIRM=0
FORCE_NONEMPTY=0
SKIP_RUNNING_CHECK=0
VERIFY_SQL=""
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
START_SECONDS="$SECONDS"
STEP="init"
CONTAINER_DUMP=""

usage() {
	sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'
}

log() { printf '[restore %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }
fail() {
	printf '[restore ERROR] %s\n' "$*" >&2
	exit 1
}

cleanup() {
	if [ -n "$CONTAINER_DUMP" ]; then
		docker compose -f "$COMPOSE_FILE" exec -T "$PG_SERVICE" rm -f "$CONTAINER_DUMP" >/dev/null 2>&1 || true
	fi
}
trap cleanup EXIT

read_env_value() {
	local key="$1" file="$2"
	[ -f "$file" ] || return 0
	awk -F= -v k="$key" '
		$1 == k {
			sub(/^[^=]*=/, "")
			gsub(/^["'\'']|["'\'']$/, "")
			print
			exit
		}
	' "$file"
}

while [ $# -gt 0 ]; do
	case "$1" in
	--dump) DUMP_FILE="${2:?}"; shift ;;
	--media-archive) MEDIA_ARCHIVE="${2:?}"; shift ;;
	--compose-file) COMPOSE_FILE="${2:?}"; shift ;;
	--service) PG_SERVICE="${2:?}"; shift ;;
	--db-env-file) DB_ENV_FILE="${2:?}"; shift ;;
	--media-root) MEDIA_ROOT="${2:?}"; shift ;;
	--db-user) DB_USER="${2:?}"; shift ;;
	--db-name) DB_NAME="${2:?}"; shift ;;
	--verify-sql) VERIFY_SQL="${2:?}"; shift ;;
	--dry-run) DRY_RUN=1 ;;
	--confirm) CONFIRM=1 ;;
	--force-nonempty) FORCE_NONEMPTY=1 ;;
	--skip-running-check) SKIP_RUNNING_CHECK=1 ;;
	-h | --help) usage; exit 0 ;;
	*) fail "未知参数：$1（--help 查看用法）" ;;
	esac
	shift
done

STEP="validate-inputs"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
[ -n "$DUMP_FILE" ] || fail "必须用 --dump 指定数据库转储文件"
[ -f "$DUMP_FILE" ] || fail "转储文件不存在：$DUMP_FILE"
[ -s "$DUMP_FILE" ] || fail "转储文件为空：$DUMP_FILE"
[ -f "$COMPOSE_FILE" ] || fail "Compose 文件不存在：$COMPOSE_FILE"
if [ -n "$MEDIA_ARCHIVE" ] && [ ! -f "$MEDIA_ARCHIVE" ]; then
	fail "媒体归档不存在：$MEDIA_ARCHIVE"
fi
[ -f "$DB_ENV_FILE" ] || fail "数据库 env 文件不存在：$DB_ENV_FILE"

STEP="resolve-target"
[ -n "$DB_USER" ] || DB_USER="$(read_env_value POSTGRES_USER "$DB_ENV_FILE")"
[ -n "$DB_NAME" ] || DB_NAME="$(read_env_value POSTGRES_DB "$DB_ENV_FILE")"
[ -n "$DB_USER" ] || fail "无法确定数据库用户（env 文件缺 POSTGRES_USER，且未提供 --db-user）"
[ -n "$DB_NAME" ] || fail "无法确定数据库名（env 文件缺 POSTGRES_DB，且未提供 --db-name）"

STEP="compose-config"
docker compose -f "$COMPOSE_FILE" config --quiet || fail "Compose 配置校验失败：$COMPOSE_FILE"
PG_CID="$(docker compose -f "$COMPOSE_FILE" ps -q "$PG_SERVICE" 2>/dev/null || true)"
[ -n "$PG_CID" ] || fail "数据库服务 $PG_SERVICE 未运行；恢复需要数据库容器在线（不要用 down -v 重置环境）"

# 固定 </dev/null：避免子进程从调用方 stdin 读取（脚本被 `bash -s` 等方式从 stdin 执行时，
# docker exec 可能吞掉后续脚本内容）。
compose_exec() { docker compose -f "$COMPOSE_FILE" exec -T "$PG_SERVICE" "$@" </dev/null; }

STEP="verify-dump"
if command -v pg_restore >/dev/null 2>&1; then
	pg_restore --list "$DUMP_FILE" >/dev/null 2>&1 || fail "转储不可读：pg_restore --list 失败"
else
	# 此调用单独保留 stdin：把转储内容喂给容器内 pg_restore
	docker compose -f "$COMPOSE_FILE" exec -T "$PG_SERVICE" pg_restore --list /dev/stdin <"$DUMP_FILE" >/dev/null 2>&1 \
		|| fail "转储不可读（容器内 pg_restore 失败）"
fi
TOC_ENTRIES="$(command -v pg_restore >/dev/null 2>&1 && pg_restore --list "$DUMP_FILE" | grep -cv '^;' || echo '?')"
log "转储可读性校验通过（TOC 条目约 $TOC_ENTRIES）"

STEP="verify-media-archive"
MEDIA_ENTRIES=0
if [ -n "$MEDIA_ARCHIVE" ]; then
	MEDIA_ENTRIES="$(tar -tzf "$MEDIA_ARCHIVE" | grep -cv '/$' || true)"
	log "媒体归档可读：文件条目 $MEDIA_ENTRIES"
fi

if [ "$DRY_RUN" -eq 1 ]; then
	log "dry-run 校验通过：转储/媒体归档可读、目标库 $DB_NAME@$PG_SERVICE 在线。"
	log "dry-run 未写入任何数据；计划步骤：检查目标库为空 → 停写（api/worker 已停止）→ pg_restore → 媒体解包 → 校验 → 记录 RTO。"
	printf 'RESTORE_DRYRUN_OK dump=%s media=%s\n' "$DUMP_FILE" "${MEDIA_ARCHIVE:-none}"
	exit 0
fi

[ "$CONFIRM" -eq 1 ] || fail "正式恢复必须显式 --confirm（建议先用 --dry-run 校验）"

STEP="check-writers"
if [ "$SKIP_RUNNING_CHECK" -eq 0 ]; then
	for svc in api worker; do
		RUNNING="$(docker compose -f "$COMPOSE_FILE" ps -q "$svc" 2>/dev/null || true)"
		[ -z "$RUNNING" ] || fail "服务 $svc 仍在运行：恢复前必须停写（docker compose stop $svc），或显式 --skip-running-check"
	done
	log "写入服务已停止检查通过"
fi

STEP="check-target-empty"
TABLE_COUNT="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc \
	"select count(*) from information_schema.tables where table_schema='public'" | tr -d '[:space:]')"
if [ "$TABLE_COUNT" != "0" ] && [ "$FORCE_NONEMPTY" -eq 0 ]; then
	fail "目标库 $DB_NAME 的 public schema 已有 $TABLE_COUNT 张表；空环境恢复要求先重建空库，或显式 --force-nonempty"
fi
log "目标库状态检查通过（public 表数=$TABLE_COUNT）"

STEP="restore-postgres"
CONTAINER_DUMP="/tmp/guiwei-restore-$$.dump"
docker compose -f "$COMPOSE_FILE" cp "$DUMP_FILE" "$PG_SERVICE:$CONTAINER_DUMP"
log "开始 pg_restore（--clean --if-exists --no-owner --no-privileges）"
compose_exec pg_restore -U "$DB_USER" -d "$DB_NAME" \
	--clean --if-exists --no-owner --no-privileges "$CONTAINER_DUMP"
log "数据库恢复完成"

STEP="restore-media"
if [ -n "$MEDIA_ARCHIVE" ]; then
	mkdir -p "$MEDIA_ROOT"
	if [ -n "$(find "$MEDIA_ROOT" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ] && [ "$FORCE_NONEMPTY" -eq 0 ]; then
		fail "媒体目录非空：$MEDIA_ROOT；空环境恢复要求目录为空，或显式 --force-nonempty"
	fi
	tar -xzf "$MEDIA_ARCHIVE" -C "$MEDIA_ROOT"
	RESTORED_FILES="$(find "$MEDIA_ROOT" -type f | wc -l | tr -d ' ')"
	log "媒体恢复完成：文件数 $RESTORED_FILES（归档条目 $MEDIA_ENTRIES）"
else
	log "未提供 --media-archive，跳过媒体恢复"
fi

STEP="verify"
RESTORED_TABLES="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc \
	"select count(*) from information_schema.tables where table_schema='public'" | tr -d '[:space:]')"
[ "$RESTORED_TABLES" -gt 0 ] || fail "恢复后 public schema 表数量为 0，恢复失败"
log "恢复后 public 表数：$RESTORED_TABLES"

MIGRATIONS="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc \
	"select coalesce(count(*),0) from schema_migrations" 2>/dev/null | tr -d '[:space:]' || echo 'n/a')"
log "schema_migrations 记录数：$MIGRATIONS"

SAMPLE_TABLE="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc \
	"select table_name from information_schema.tables where table_schema='public' order by random() limit 1" | tr -d '[:space:]')"
if [ -n "$SAMPLE_TABLE" ]; then
	SAMPLE_ROWS="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc \
		"select count(*) from public.\"$SAMPLE_TABLE\"" | tr -d '[:space:]')"
	log "随机抽样：表 $SAMPLE_TABLE 行数 $SAMPLE_ROWS（完整业务不变量对账属于 P8 演练清单）"
fi
if [ -n "$VERIFY_SQL" ]; then
	VERIFY_RESULT="$(compose_exec psql -U "$DB_USER" -d "$DB_NAME" -tAc "$VERIFY_SQL" | tr -d '[:space:]')"
	[ -n "$VERIFY_RESULT" ] || fail "--verify-sql 无返回结果，恢复校验失败"
	log "自定义校验 SQL 返回：$VERIFY_RESULT"
fi

STEP="done"
ELAPSED=$((SECONDS - START_SECONDS))
log "恢复完成：库 $DB_NAME，耗时 ${ELAPSED}s（RTO 目标 ≤4h，运维设计 §6.2）"
printf 'RESTORE_OK db=%s elapsed_seconds=%s\n' "$DB_NAME" "$ELAPSED"
