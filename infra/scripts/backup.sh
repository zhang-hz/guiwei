#!/usr/bin/env bash
# 归位 GUIWEI 备份脚本（主机侧，systemd timer 调用）
#
# 职责：对生产 Compose 栈执行「PostgreSQL 自定义格式转储 + MediaStore 归档 + 配置快照 + 校验和 + 保留策略」，
# 结果写入备份目录与 last-status 文件，失败以非 0 退出（供 systemd/告警脚本判断）。
#
# 安全边界：
# - 凭据只从仓库外 env 文件读取键名（POSTGRES_USER/POSTGRES_DB），不打印任何值；pg_dump 在容器内执行，
#   不经过宿主端口，也不把连接串写进命令行/日志。
# - 备份产物只写入 BACKUP_ROOT（默认 /srv/example/backups/prod）或 --dry-run 的临时目录，0600/0700。
# - 脚本不执行 docker compose down / down -v；任何清理都只作用于本脚本生成的 backup-* 目录。
#
# 用法：
#   backup.sh                 # 正式备份（生产栈运行中）
#   backup.sh --dry-run       # 校验流程：写临时目录、不清理保留策略，用于部署前演练
# 覆盖项（环境变量）：
#   GUIWEI_COMPOSE_FILE / GUIWEI_BACKUP_ROOT / GUIWEI_MEDIA_ROOT / GUIWEI_CONFIG_DIR /
#   GUIWEI_DB_ENV_FILE / GUIWEI_PG_SERVICE / GUIWEI_RETAIN_DAYS
# 命令行：
#   --compose-file <path> --backup-root <dir> --media-root <dir> --config-dir <dir>
#   --db-env-file <path> --service <name> --retain-days <n>
#   --db-user <name> --db-name <name>   # 覆盖 env 文件中的库名/用户（演练用）
set -euo pipefail
umask 077

COMPOSE_FILE="${GUIWEI_COMPOSE_FILE:-/srv/example/infra/prod/docker-compose.yml}"
BACKUP_ROOT="${GUIWEI_BACKUP_ROOT:-/srv/example/backups/prod}"
MEDIA_ROOT="${GUIWEI_MEDIA_ROOT:-/srv/example/data/files}"
CONFIG_DIR="${GUIWEI_CONFIG_DIR:-/srv/example/infra}"
DB_ENV_FILE="${GUIWEI_DB_ENV_FILE:-/srv/example/secrets/prod-db.env}"
PG_SERVICE="${GUIWEI_PG_SERVICE:-postgres}"
RETAIN_DAYS="${GUIWEI_RETAIN_DAYS:-30}"
DB_USER=""
DB_NAME=""
DRY_RUN=0
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
TS="$(date -u +%Y%m%dT%H%M%SZ)"
DEST=""
STEP="init"

usage() {
	sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
}

log() { printf '[backup %s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }
fail() {
	printf '[backup ERROR] %s\n' "$*" >&2
	exit 1
}

# 失败时写状态文件，便于 systemd/告警脚本区分“未运行”与“失败”
write_status() {
	local status="$1" message="${2:-}" duration="$3" dest="${4:-}"
	if [ -n "$dest" ] && [ -d "$dest" ]; then
		{
			printf 'status=%s\n' "$status"
			printf 'started_at=%s\n' "$STARTED_AT"
			printf 'finished_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
			printf 'duration_seconds=%s\n' "$duration"
			printf 'step=%s\n' "$STEP"
			if [ -n "$message" ]; then printf 'message=%s\n' "$message"; fi
		} >"$dest/backup-status.txt"
		if [ -f "$dest/SHA256SUMS" ]; then
			(cd "$dest" && sha256sum backup-status.txt >>SHA256SUMS)
		fi
	fi
	# 生产模式下额外写最近一次状态到 BACKUP_ROOT，供监控脚本读取
	if [ "$DRY_RUN" -eq 0 ] && [ -d "$BACKUP_ROOT" ]; then
		{
			printf 'status=%s\n' "$status"
			printf 'backup_dir=%s\n' "$dest"
			printf 'finished_at=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
			if [ -n "$message" ]; then printf 'message=%s\n' "$message"; fi
		} >"$BACKUP_ROOT/last-status.txt"
	fi
}

on_error() {
	local message="脚本在步骤 [$STEP] 失败（退出码 $?）"
	log "$message"
	write_status "failed" "$message" "$SECONDS" "$DEST"
	exit 1
}
trap on_error ERR

# 从 env 文件读取单个键（不打印值）；文件不存在返回空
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
	--dry-run) DRY_RUN=1 ;;
	--compose-file) COMPOSE_FILE="${2:?}"; shift ;;
	--backup-root) BACKUP_ROOT="${2:?}"; shift ;;
	--media-root) MEDIA_ROOT="${2:?}"; shift ;;
	--config-dir) CONFIG_DIR="${2:?}"; shift ;;
	--db-env-file) DB_ENV_FILE="${2:?}"; shift ;;
	--service) PG_SERVICE="${2:?}"; shift ;;
	--retain-days) RETAIN_DAYS="${2:?}"; shift ;;
	--db-user) DB_USER="${2:?}"; shift ;;
	--db-name) DB_NAME="${2:?}"; shift ;;
	-h | --help) usage; exit 0 ;;
	*) fail "未知参数：$1（--help 查看用法）" ;;
	esac
	shift
done

STEP="validate-inputs"
command -v docker >/dev/null 2>&1 || fail "未找到 docker 命令"
[ -f "$COMPOSE_FILE" ] || fail "Compose 文件不存在：$COMPOSE_FILE"
[ -d "$MEDIA_ROOT" ] || fail "MediaStore 目录不存在：$MEDIA_ROOT"
[ -f "$DB_ENV_FILE" ] || fail "数据库 env 文件不存在：$DB_ENV_FILE（P8 部署前必须先创建）"

[ -n "$DB_USER" ] || DB_USER="$(read_env_value POSTGRES_USER "$DB_ENV_FILE")"
[ -n "$DB_NAME" ] || DB_NAME="$(read_env_value POSTGRES_DB "$DB_ENV_FILE")"
[ -n "$DB_USER" ] || fail "无法确定数据库用户：env 文件缺少 POSTGRES_USER，且未提供 --db-user"
[ -n "$DB_NAME" ] || fail "无法确定数据库名：env 文件缺少 POSTGRES_DB，且未提供 --db-name"

STEP="compose-config"
docker compose -f "$COMPOSE_FILE" config --quiet || fail "Compose 配置校验失败：$COMPOSE_FILE"

STEP="check-container"
PG_CID="$(docker compose -f "$COMPOSE_FILE" ps -q "$PG_SERVICE" 2>/dev/null || true)"
[ -n "$PG_CID" ] || fail "数据库服务 $PG_SERVICE 未运行（请先执行 P8 发布流程；本脚本不启动服务）"

STEP="prepare-destination"
if [ "$DRY_RUN" -eq 1 ]; then
	DEST="$(mktemp -d "/tmp/example-backup-dryrun-${TS}-XXXXXX")"
	log "dry-run 模式：写入临时目录 $DEST（不触碰正式备份）"
else
	mkdir -p "$BACKUP_ROOT"
	chmod 700 "$BACKUP_ROOT"
	DEST="$BACKUP_ROOT/backup-$TS"
	mkdir -p "$DEST"
	chmod 700 "$DEST"
fi

# 固定 </dev/null：避免子进程从调用方 stdin 读取（脚本被 `bash -s` 等方式从 stdin 执行时，
# docker exec 可能吞掉后续脚本内容）。
compose_exec() { docker compose -f "$COMPOSE_FILE" exec -T "$PG_SERVICE" "$@" </dev/null; }
size_of() { wc -c <"$1" | tr -d ' '; }

# 校验转储可读：优先使用宿主 pg_restore（同一主版本或更新版本），否则用容器内 pg_restore 读 stdin
verify_dump() {
	local dump="$1"
	if command -v pg_restore >/dev/null 2>&1; then
		pg_restore --list "$dump" >/dev/null 2>&1
		return
	fi
	# 此调用单独保留 stdin：把转储内容喂给容器内 pg_restore（不走 compose_exec）
	docker compose -f "$COMPOSE_FILE" exec -T "$PG_SERVICE" pg_restore --list /dev/stdin </"$dump" >/dev/null 2>&1
}

STEP="dump-postgres"
DUMP_FILE="$DEST/db-$DB_NAME-$TS.dump"
log "开始转储数据库 $DB_NAME（容器内 pg_dump -Fc）"
compose_exec pg_dump -U "$DB_USER" -Fc "$DB_NAME" >"$DUMP_FILE"
[ -s "$DUMP_FILE" ] || fail "数据库转储为空：$DUMP_FILE"
log "数据库转储完成：$(basename "$DUMP_FILE") $(size_of "$DUMP_FILE") bytes"

STEP="verify-dump"
verify_dump "$DUMP_FILE" || fail "转储校验失败：pg_restore --list 无法读取 $DUMP_FILE"
log "转储可读性校验通过"

STEP="archive-media"
MEDIA_ARCHIVE="$DEST/media-$TS.tar.gz"
# 只归档 MediaStore 根目录内容；使用相对路径，恢复时按目录还原
tar -C "$MEDIA_ROOT" -czf "$MEDIA_ARCHIVE" .
[ -s "$MEDIA_ARCHIVE" ] || fail "MediaStore 归档为空：$MEDIA_ARCHIVE"
log "MediaStore 归档完成：$(basename "$MEDIA_ARCHIVE") $(size_of "$MEDIA_ARCHIVE") bytes"

STEP="archive-config"
CONFIG_ARCHIVE="$DEST/config-$TS.tar.gz"
CONFIG_ITEMS=()
for item in prod scripts dev; do
	if [ -e "$CONFIG_DIR/$item" ]; then CONFIG_ITEMS+=("$item"); fi
done
if [ "${#CONFIG_ITEMS[@]}" -gt 0 ]; then
	tar -C "$CONFIG_DIR" -czf "$CONFIG_ARCHIVE" "${CONFIG_ITEMS[@]}"
	[ -s "$CONFIG_ARCHIVE" ] || fail "配置快照为空：$CONFIG_ARCHIVE"
	log "配置快照完成：$(basename "$CONFIG_ARCHIVE")（${CONFIG_ITEMS[*]}，不含 secrets）"
else
	CONFIG_ARCHIVE=""
	log "警告：未找到可快照的配置目录（$CONFIG_DIR），跳过配置归档"
fi

STEP="checksums"
(
	cd "$DEST"
	sha256sum ./*.dump ./*.tar.gz 2>/dev/null >SHA256SUMS
	sha256sum -c SHA256SUMS >/dev/null
)
log "校验和生成并验证通过：SHA256SUMS"

STEP="retention"
if [ "$DRY_RUN" -eq 1 ]; then
	log "dry-run：跳过保留策略清理（正式模式保留 ${RETAIN_DAYS} 天）"
else
	REMOVED=0
	while IFS= read -r old_dir; do
		rm -rf -- "$old_dir"
		REMOVED=$((REMOVED + 1))
	done < <(find "$BACKUP_ROOT" -maxdepth 1 -type d -name 'backup-*' -mtime +"$RETAIN_DAYS" 2>/dev/null || true)
	log "保留策略：删除 ${REMOVED} 个超过 ${RETAIN_DAYS} 天的旧备份"
fi

STEP="status"
write_status "ok" "" "$SECONDS" "$DEST"
SUMMARY="数据库 $(size_of "$DUMP_FILE") bytes / 媒体 $(size_of "$MEDIA_ARCHIVE") bytes"
if [ "$DRY_RUN" -eq 1 ]; then
	log "dry-run 成功：$SUMMARY；演练目录保留在 $DEST（确认后手工删除）"
else
	log "备份成功：$SUMMARY；目录 $DEST"
fi
printf 'BACKUP_OK dir=%s\n' "$DEST"
