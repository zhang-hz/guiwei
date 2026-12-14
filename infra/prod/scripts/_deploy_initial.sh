#!/usr/bin/env bash
# 空白主机首次基线（`deploy --initial`）的只读前置与数据库初始化原语。
#
# 职责：判定目标主机尚无本项目运行面（site/current、site/releases、本项目容器、
# postgres 数据目录与 api 端口），从 prod-db.env 解析目标库身份，启动空 postgres、
# 确认目标库为空，调用 db-rebuild.py 一次性完成 bundle 迁移与 minimal seed，并在部署
# 成功后生成一次基线备份。
#
# 边界：不解析命令参数、不做部署编排、不安装控制面/站点、不加载或替换镜像、不切换
# site/current、不写部署历史；不删除数据库卷或容器；失败只返回非零或置 PREFLIGHT_FAIL，
# 由 deploy.sh 决定失败语义（initial 无回滚点，不自动回滚）。
#
# 依赖方向：由 deploy.sh 在 `_lib.sh`/`_oss.sh` 之后 source；使用 compose、
# container_health、wait_container_healthy、env_value 原语与调用方提供的 STATE_DIR、
# BUNDLE_DIR、RELEASE、PSQL_CMD、EMBEDDING_FLAG；禁止反向 source deploy.sh，也不被
# 其它命令脚本依赖。
#
# 关键不变量：
# - 空白判定只读：任一命中即视为“不是空白主机”，不启动数据库、不写运行面；
# - initial 只用于没有 site/current、既有镜像与恢复点的主机；已有运行面必须走普通
#   deploy 或 fresh；
# - 数据库重建只针对 prod-db.env 声明的 guiwei 库，委托 db-rebuild.py 复核身份、迁移
#   版本、条数与 seed 计数；
# - 失败不自动回滚、不删除容器或卷，postgres 与数据目录保留供排障。

# 空白判定命中项与数据库初始化阶段；供 deploy.sh 组装诊断与分支。
INITIAL_BLANK_CONFLICTS=""
INITIAL_REBUILD_STAGE=""
INITIAL_EMPTY_TABLE_COUNT=""
INITIAL_BACKUP_PATH=""
INITIAL_BACKUP_KIND=""

# 端口是否已有监听：直接解析 /proc/net/tcp{,6}，不依赖 ss/lsof。
# 用于在空白主机预检中识别 api 端口 3000 已被占用；只读，不建立连接。
initial_port_listening() {
  local port="$1" hex suffix
  hex=$(printf '%04X' "$port")
  suffix=":$hex"
  awk -v suffix="$suffix" \
    '$4 == "0A" && substr($2, length($2) - length(suffix) + 1) == suffix { found = 1 } END { exit(found ? 0 : 1) }' \
    /proc/net/tcp /proc/net/tcp6 2>/dev/null
}

# 空白主机预检：任一既有运行面痕迹即拒绝。只读检查，不启动/停止任何容器。
# 返回 0 表示空白；返回 1 表示不是空白主机或无法确认（均已置 PREFLIGHT_FAIL）。
initial_blank_host_preflight() {
  local conflicts="" cid svc
  if [ -e "$SITE/current" ] || [ -L "$SITE/current" ]; then
    conflicts="${conflicts}site/current 已存在"$'\n'
  fi
  if [ -d "$SITE/releases" ] \
      && [ -n "$(find "$SITE/releases" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]; then
    conflicts="${conflicts}site/releases 非空"$'\n'
  fi
  for svc in postgres api worker renderer; do
    # renderer 由 override 定义；未安装 override 的环境没有该服务，跳过查询，
    # 避免把“服务不存在”误判为查询失败。
    if [ "$svc" = "renderer" ] && [ ! -f "$RENDERER_COMPOSE_FILE" ]; then
      continue
    fi
    if ! cid=$(compose ps -a -q "$svc" 2>/dev/null); then
      preflight_fail "initial 无法查询本项目 $svc 容器状态（docker compose ps 失败），不能确认空白主机"
      return 1
    fi
    [ -z "$cid" ] || conflicts="${conflicts}本项目 $svc 容器已存在"$'\n'
  done
  if [ -d "$GUIWEI_PG_DIR" ] \
      && [ -n "$(find "$GUIWEI_PG_DIR" -mindepth 1 -maxdepth 1 -print -quit 2>/dev/null)" ]; then
    conflicts="${conflicts}${GUIWEI_PG_DIR} 非空"$'\n'
  fi
  if initial_port_listening 3000; then
    conflicts="${conflicts}api 端口 3000 已被监听"$'\n'
  fi
  if [ -n "$conflicts" ]; then
    INITIAL_BLANK_CONFLICTS="$conflicts"
    preflight_fail "目标主机不是空白主机（--initial 只用于首次基线）："$'\n'"${conflicts%$'\n'}"
    return 1
  fi
  return 0
}

# 从 prod-db.env 读取 initial 的目标库身份并写入 DB_USER/DB_NAME。
# initial 在 postgres 启动前无法用 compose exec 读取容器环境，因此以 secrets 中的
# POSTGRES_USER/POSTGRES_DB 为权威；db-rebuild.py 仍会在连接后复核实际身份。
initial_database_identity() {
  local db_env="$SECRETS_DIR/prod-db.env"
  if [ ! -f "$db_env" ]; then
    preflight_fail "initial 需要 $db_env 提供 POSTGRES_USER/POSTGRES_DB（仓库外 secrets，0600）"
    return 1
  fi
  DB_USER=$(env_value "$db_env" POSTGRES_USER)
  DB_NAME=$(env_value "$db_env" POSTGRES_DB)
  if [ -z "$DB_USER" ] || [ -z "$DB_NAME" ]; then
    preflight_fail "prod-db.env 缺少 POSTGRES_USER 或 POSTGRES_DB，无法构造 initial 的 psql 命令"
    return 1
  fi
  if [ "$DB_USER" != "guiwei" ] || [ "$DB_NAME" != "guiwei" ]; then
    preflight_fail "initial 目标库/用户必须是 guiwei：POSTGRES_DB=${DB_NAME} POSTGRES_USER=${DB_USER}"
    return 1
  fi
  return 0
}

# 启动 postgres 并等待 healthy（180s）。数据目录为空是空白预检的前置结果，
# 这里只创建新容器与空数据卷；失败由调用方走 deploy_fail（不删除现场）。
initial_start_postgres() {
  if ! compose up -d --no-deps postgres >> "$STATE_DIR/initial-postgres.log" 2>&1; then
    return 1
  fi
  wait_container_healthy postgres 180
}

# 确认目标库 public schema 没有业务表。表数写入 INITIAL_EMPTY_TABLE_COUNT 供诊断；
# 查询失败返回非零，不把“读不到”当成“空库”。
initial_assert_empty_database() {
  INITIAL_EMPTY_TABLE_COUNT=$("${PSQL_CMD[@]}" -X -q -tA \
    -c "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'" \
    2>/dev/null | tr -d '[:space:]' || true)
  [ -n "$INITIAL_EMPTY_TABLE_COUNT" ] && [ "$INITIAL_EMPTY_TABLE_COUNT" = "0" ]
}

# 解包 bundle 迁移/seed 并调用 db-rebuild.py 重建空 schema、应用迁移与 minimal seed。
# 成功输出写 STATE_DIR/fresh-db.json；失败返回非零并通过 INITIAL_REBUILD_STAGE 区分
# 解包失败（未写数据库）与数据库重建失败，供 deploy.sh 生成对应失败原因。
initial_rebuild_database() {
  local migrations_dir="$STATE_DIR/migrations" seed_dir="$STATE_DIR/seed" rc=0
  INITIAL_REBUILD_STAGE="unpack-migrations"
  mkdir -p "$migrations_dir" "$seed_dir"
  if ! tar -xzf "$BUNDLE_DIR/migrations-$RELEASE.tar.gz" -C "$migrations_dir"; then
    return 1
  fi
  INITIAL_REBUILD_STAGE="unpack-seed"
  if ! tar -xzf "$BUNDLE_DIR/seed-$RELEASE.tar.gz" -C "$seed_dir"; then
    return 1
  fi
  INITIAL_REBUILD_STAGE="db-rebuild"
  python3 "$SCRIPT_DIR/db-rebuild.py" \
    --migrations "$migrations_dir/migrations" \
    --seed-file "$seed_dir/seed/minimal-seed.sql" \
    --seed-manifest "$seed_dir/seed/seed-manifest.json" \
    --embedding-enabled "$EMBEDDING_FLAG" -- "${PSQL_CMD[@]}" \
    > "$STATE_DIR/fresh-db.json" 2> "$STATE_DIR/fresh-db.log" || rc=$?
  [ "$rc" -eq 0 ] || return "$rc"
  INITIAL_REBUILD_STAGE="completed"
  return 0
}

# 部署成功后的基线备份：production 写 OSS，dev 写隔离本地归档。失败只返回非零，
# 由调用方记 WARN；部署结果已提交，不因备份失败回滚。成功后设置
# INITIAL_BACKUP_PATH/INITIAL_BACKUP_KIND 供日志与证据引用。
initial_backup_after_success() {
  local log="$STATE_DIR/initial-backup.log" label="initial-baseline"
  : > "$log"
  INITIAL_BACKUP_PATH=""
  if [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
    INITIAL_BACKUP_KIND="oss"
    if ! bash "$SCRIPT_DIR/ops-backup.sh" --label "$label" >> "$log" 2>&1; then
      INITIAL_BACKUP_KIND="failed"
      return 1
    fi
    INITIAL_BACKUP_PATH=$(grep -h '^OPS_BACKUP_OK=' "$log" | tail -1 | cut -d= -f2-)
  else
    INITIAL_BACKUP_KIND="local-archive-deviation"
    if ! bash "$SCRIPT_DIR/ops-backup-local.sh" --label "$label" --release "$RELEASE" >> "$log" 2>&1; then
      INITIAL_BACKUP_KIND="failed"
      return 1
    fi
    INITIAL_BACKUP_PATH=$(grep -h '^OPS_LOCAL_BACKUP_OK=' "$log" | tail -1 | cut -d= -f2-)
  fi
  [ -n "$INITIAL_BACKUP_PATH" ]
}
