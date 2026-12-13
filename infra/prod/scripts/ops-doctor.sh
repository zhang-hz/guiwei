#!/usr/bin/env bash
# 宿主运维自检：环境标识/目录/权限/配置/容器/单元/API 回环/磁盘水位与构成/OSS/状态
# 新鲜度/数据库不变量。
#
# 职责：只读检查目标环境本机控制面与运行面是否满足基线，输出 PASS/WARN/FAIL 与
# `--json` 机器结果；存在 FAIL 时退出 1。
#
# 边界：不修复、不重启容器、不写 ops 状态、不读取 secrets 内容、不访问网络（本机
# 端点探测除外）；不按主机名猜测环境；数据库对账只执行只读 SQL，不修数据、不开单。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；单元模板与渲染逻辑来自 `_lib.sh`，
# 本脚本不复制单元清单。应用容器只通过 compose/健康查询读取。
#
# 关键不变量：
# - 备份/校验 timer 在 OSS 或隔离本地归档链路可用时应激活；无可用链路时保持禁用；
# - 单元文件内容必须与模板渲染结果一致，缺失或被修改即失败；
# - 磁盘水位统一用 df 口径 used/(used+avail)：75% WARN、85% FAIL（严重）、88% FAIL
#   （阻断部署水位）；同时报告 releases bundle 份数/字节与 Docker 镜像可回收量；
# - secrets 只检查路径、属主与模式，不读取值；
# - 控制面已安装状态记录接受 schemaVersion 1（旧记录）与 2（含受管文件清单 `files`），
#   v2 的 files 必须是合法安装路径；记录非法/损坏 FAIL；控制面能力门禁读环境 ops 目录下
#   的同一份记录（与安装器 `_control_plane_common.installed_state_path` 同口径）；
# - 数据库不变量差异只报 WARN（已知偏差由人判断、修复单独立项），SQL 执行失败才 FAIL；
# - 告警不改变退出码，失败项使退出码为 1。
#
# 用法：ops doctor [--json]
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

JSON=0
case "${1:-}" in
  --json) JSON=1 ;;
  '') : ;;
  *) die_usage "doctor 未知参数：$1（仅支持 --json）" ;;
esac
[ "$#" -le 1 ] || die_usage "doctor 只接受一个 --json 参数"

TMP=$(mktemp -d /tmp/guiwei-doctor.XXXXXX)
trap 'rm -rf "$TMP"' EXIT
CHECKS="$TMP/checks.tsv"
: > "$CHECKS"
add() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$CHECKS"; }

# Docker 人类可读容量（如 `13.2GB`）转字节；无法解析返回 0。
human_to_bytes() {
  python3 - "$1" <<'PY'
import re, sys
value = (sys.argv[1] if len(sys.argv) > 1 else '').strip()
match = re.fullmatch(r'([0-9]+(?:\.[0-9]+)?)\s*([kKmMgGtT]?[bB])', value)
if not match:
    print(0)
else:
    number = float(match.group(1))
    unit = match.group(2).lower()
    factor = {'b': 1, 'kb': 1000, 'mb': 1000 ** 2, 'gb': 1000 ** 3, 'tb': 1000 ** 4}[unit]
    print(int(number * factor))
PY
}

# 发布产物构成：releases/ 直接子目录数量与字面字节数。
releases_composition() {
  python3 - "$ROOT/releases" <<'PY'
import os, sys
root = sys.argv[1]
count = 0
total = 0
try:
    names = sorted(os.listdir(root))
except OSError:
    names = []
for name in names:
    path = os.path.join(root, name)
    if not os.path.isdir(path) or os.path.islink(path):
        continue
    count += 1
    for base, _dirs, files in os.walk(path):
        for filename in files:
            try:
                total += os.lstat(os.path.join(base, filename)).st_size
            except OSError:
                continue
print('%d %d' % (count, total))
PY
}

# Docker 镜像总量与可回收量（`总量|可回收`）；不可用时输出空。
docker_composition() {
  docker system df 2>/dev/null | awk '$1=="Images"{print $4"|"$5; exit}'
}

check_dir() {
  if [ -d "$2" ]; then add ok "$1" "$2"; else add fail "$1" "目录不存在：$2"; fi
}
check_mode() {
  local name="$1" path="$2" expected="$3" actual
  if [ ! -e "$path" ]; then add fail "$name" "不存在：$path"; return; fi
  actual=$(stat -c %a "$path")
  if [ "$actual" = "$expected" ]; then add ok "$name" "mode=$actual"; else add fail "$name" "mode=$actual（期望 $expected）"; fi
}
check_owner() {
  local name="$1" path="$2" expected="$3" actual
  if [ ! -e "$path" ]; then add fail "$name" "不存在：$path"; return; fi
  actual=$(stat -c %U:%G "$path")
  if [ "$actual" = "$expected" ]; then add ok "$name" "owner=$actual"; else add fail "$name" "owner=$actual（期望 $expected）"; fi
}

# 环境标识：缺失或与所选环境不一致时，后续命令与 systemd 单元无法安全确定目标环境。
for identity in "$OPS_ENV_IDENTITY_FILE" "$ROOT/$OPS_ENV_ROOT_MARKER"; do
  if [ -f "$identity" ] && [ "$(tr -d '[:space:]' < "$identity")" = "$OPS_ENV_NAME" ]; then
    add ok "env_identity.$(basename "$identity")" "=$OPS_ENV_NAME"
  else
    add fail "env_identity.$(basename "$identity")" "缺失或与 $OPS_ENV_NAME 不一致（运行 ops bootstrap）"
  fi
done

check_dir ROOT "$ROOT"
check_dir APP "$APP"
check_dir SITE "$SITE"
check_dir OPS_DIR "$OPS_DIR"
check_dir SECRETS_DIR "$SECRETS_DIR"
check_dir RELEASES "$ROOT/releases"
check_mode "root_mode" "$ROOT" "$OPS_ROOT_MODE"
check_mode "secrets_mode" "$SECRETS_DIR" 700
check_owner "secrets_owner" "$SECRETS_DIR" "root:root"
check_mode "ops_mode" "$OPS_DIR" "$OPS_OPS_MODE"
check_mode "history_mode" "$OPS_DIR/history" 700
check_mode "audit_mode" "$OPS_DIR/audit" 700
if [ -f "$OPS_DIR/audit/audit.jsonl" ]; then
  check_mode "audit_file_mode" "$OPS_DIR/audit/audit.jsonl" 600
else
  add fail audit_file "缺少 $OPS_DIR/audit/audit.jsonl"
fi

ops_path=$(command -v ops || true)
if [ -z "$ops_path" ] || [ ! -x "$ops_path" ]; then
  add fail ops_link "ops 未安装或不可执行（运行 ops bootstrap）"
else
  ops_target=$(readlink -f "$ops_path" 2>/dev/null || true)
  expected_target=$(readlink -f "$SCRIPT_DIR/ops.sh")
  if [ "$ops_target" = "$expected_target" ]; then
    add ok ops_link "$ops_path -> $ops_target"
  else
    add fail ops_link "入口 $ops_path 指向 ${ops_target:-unknown}（期望 $expected_target）"
  fi
fi

# 控制面属主：脚本与单元模板必须归 root，且脚本可执行。
if [ "$(stat -c %U:%G "$SCRIPT_DIR")" = "root:root" ]; then
  add ok control_plane.owner "root:root"
else
  add fail control_plane.owner "$(stat -c %U:%G "$SCRIPT_DIR")（期望 root:root）"
fi
bad_mode=$(find "$SCRIPT_DIR" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.py' \) ! -perm 755 | head -1 || true)
if [ -n "$bad_mode" ]; then add fail control_plane.mode "脚本模式非 755：$(basename "$bad_mode")"; else add ok control_plane.mode "scripts 755"; fi
bad_owner=$(find "$SCRIPT_DIR" -maxdepth 1 -type f \( -name '*.sh' -o -name '*.py' \) ! -user root | head -1 || true)
if [ -n "$bad_owner" ]; then add fail control_plane.scripts "脚本属主非 root：$(basename "$bad_owner")"; else add ok control_plane.scripts "root:root"; fi
bad_unit=$(find "$(ops_unit_template_dir)" -maxdepth 1 -type f ! -user root | head -1 || true)
if [ -n "$bad_unit" ]; then add fail control_plane.units "单元模板属主非 root：$(basename "$bad_unit")"; else add ok control_plane.units "root:root"; fi

# deploy.env 与运行参数（非密钥）；路径/项目/域名一致性已由 _lib.sh 校验。
if [ -f "$ENV_FILE" ]; then
  add ok deploy_env "$ENV_FILE"
  check_mode deploy_env.mode "$ENV_FILE" "$OPS_DEPLOY_ENV_MODE"
  check_owner deploy_env.owner "$ENV_FILE" "root:root"
  for key in GUIWEI_IMAGE_TAG GUIWEI_SITE_ADDRESS GUIWEI_COMPOSE_PROJECT; do
    value=$(env_value "$ENV_FILE" "$key")
    if [ -n "$value" ]; then add ok "deploy_env.$key" "$value"; else add fail "deploy_env.$key" "未设置"; fi
  done
  if [ "$(env_value "$ENV_FILE" GUIWEI_SITE_ADDRESS)" = "$DOMAIN" ]; then
    add ok deploy_env.domain "$DOMAIN"
  else
    add fail deploy_env.domain "站点域名与所选环境不一致"
  fi
  if [ "$(env_value "$ENV_FILE" GUIWEI_COMPOSE_PROJECT)" = "$PROJECT" ]; then
    add ok deploy_env.project "$PROJECT"
  else
    add fail deploy_env.project "Compose 项目与所选环境不一致"
  fi
else
  add fail deploy_env "缺少 $ENV_FILE（运行 ops bootstrap）"
fi

# 已安装控制面版本记录：回滚/部署守卫依赖它证明不降级；缺失只告警，损坏则失败。
STATE_FILE="$OPS_DIR/control-plane-state.json"
if [ -f "$STATE_FILE" ]; then
  check_mode control_plane_state.mode "$STATE_FILE" 644
  check_owner control_plane_state.owner "$STATE_FILE" "root:root"
  if python3 - "$STATE_FILE" > "$TMP/control-plane-state.txt" 2>/dev/null <<'PY'
import json, re, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
schema = data.get('schemaVersion')
revision = data.get('revision')
capabilities = data.get('capabilities')
# 与 _control_plane_common.load_installed_state_file 同口径：schemaVersion 1 是旧记录
# （无受管文件清单）；2 额外记录 files（安装路径数组，安装器升级剪枝依赖它）。
if schema not in (1, 2):
    raise SystemExit(1)
if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
    raise SystemExit(1)
if not isinstance(capabilities, list) or any(not isinstance(item, str) for item in capabilities):
    raise SystemExit(1)
files = data.get('files') if schema == 2 else None
if schema == 2:
    if not isinstance(files, list) or any(not isinstance(item, str) for item in files):
        raise SystemExit(1)
    for item in files:
        if not re.match(r'^app/[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$', item) or '..' in item.split('/'):
            raise SystemExit(1)
summary = f"schemaVersion={schema} revision={revision} capabilities={','.join(sorted(capabilities))}"
if schema == 2:
    summary += f" files={len(files)}"
print(summary)
PY
  then
    add ok control_plane_state "$(cat "$TMP/control-plane-state.txt")"
  else
    add fail control_plane_state "状态记录非法：$STATE_FILE（运行 ops doctor 核对或重新受控部署）"
  fi
else
  add warn control_plane_state "缺少控制面版本记录（首次部署前正常；整包回滚会被守卫拒绝）"
fi

for file in $(ops_required_secret_files); do
  path="$SECRETS_DIR/$file"
  if [ ! -f "$path" ]; then
    add fail "secrets.$file" "缺少（需人工提供）"
  elif [ "$(stat -c %a "$path")" != "600" ]; then
    add fail "secrets.$file" "mode=$(stat -c %a "$path")（期望 600）"
  elif [ "$(stat -c %U:%G "$path")" != "root:root" ]; then
    add fail "secrets.$file" "owner=$(stat -c %U:%G "$path")（期望 root:root）"
  else
    add ok "secrets.$file" "存在（600 root:root，未读取内容）"
  fi
done

if compose config -q >"$TMP/compose.log" 2>&1; then
  add ok compose_config "通过"
  compose_project=$(compose config --format json 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin).get("name",""))' 2>/dev/null || true)
  if [ "$compose_project" = "$PROJECT" ]; then
    add ok compose_project "$compose_project"
  else
    add fail compose_project "${compose_project:-unknown}（期望 $PROJECT）"
  fi
else
  add fail compose_config "compose config 失败（见日志摘要：$(tail -1 "$TMP/compose.log" | cut -c1-160)）"
fi

for svc in postgres api worker; do
  health=$(container_health "$svc")
  case "$health" in
    healthy|running) add ok "container.$svc" "$health" ;;
    missing) add fail "container.$svc" "未运行" ;;
    *) add fail "container.$svc" "状态 $health" ;;
  esac
done
if [ -f "$RENDERER_COMPOSE_FILE" ]; then
  health=$(container_health renderer)
  case "$health" in
    healthy|running) add ok container.renderer "$health" ;;
    missing) add fail container.renderer "未运行" ;;
    *) add fail container.renderer "状态 $health" ;;
  esac
fi

# 数据库不变量对账：与 `ops test --profile db` 共用同一批只读 SQL（安装态 sql/reconcile），
# 差异只报 WARN（已知基线由人判断、修复单独立项），SQL 执行失败才 FAIL；不自动修数据。
# 控制面能力门禁：capability `bundle-db-sql` 表示随包携带对账 SQL；带能力却缺失 → FAIL（控制面不完整，
# 提示重新部署）；旧控制面（revision<3 且无该能力，如回滚窗口）→ WARN，升级后恢复 FAIL 语义。
RECONCILE_SQL_DIR="${GUIWEI_RECONCILE_SQL_DIR:-$APP/infra/prod/sql/reconcile}"
REPAIR_SQL_DIR="${GUIWEI_REPAIR_SQL_DIR:-$APP/infra/prod/sql/repair}"
# 已安装控制面版本记录在环境 ops 目录（安装器 --root 指向环境根目录，状态路径为
# root/ops/control-plane-state.json）；能力门禁必须读同一份事实，不能另拼 app 子路径。
CONTROL_STATE_FILE="$OPS_DIR/control-plane-state.json"
control_capability() {
  python3 - "$CONTROL_STATE_FILE" "$1" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
except Exception:
    print('unknown')
    raise SystemExit(0)
key = sys.argv[2]
if key == 'bundle-db-sql':
    caps = data.get('capabilities') or []
    print('yes' if 'bundle-db-sql' in caps else 'no')
elif key == 'revision':
    print(data.get('revision', 'unknown'))
PY
}
control_revision=$(control_capability revision)
control_has_sql=$(control_capability 'bundle-db-sql')
# 仓库回退仅用于未安装控制面的本机诊断；安装态路径优先。
if [ ! -d "$RECONCILE_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/reconcile" ]; then
  RECONCILE_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/reconcile"
fi
if [ ! -d "$REPAIR_SQL_DIR" ] && [ -d "$SCRIPT_DIR/../../../scripts/db/repair" ]; then
  REPAIR_SQL_DIR="$SCRIPT_DIR/../../../scripts/db/repair"
fi
if [ ! -d "$RECONCILE_SQL_DIR" ] && [ ! -d "$REPAIR_SQL_DIR" ]; then
  if [ "$control_has_sql" = "yes" ]; then
    add fail db.invariants "控制面不完整：capability bundle-db-sql 存在但缺少 $APP/infra/prod/sql/{reconcile,repair}；请重新部署"
  elif [ "$control_revision" = "unknown" ] || { [ "$control_revision" != "unknown" ] && [ "$control_revision" -lt 3 ] 2>/dev/null; }; then
    add warn db.invariants "旧控制面未含对账 SQL（revision=${control_revision:-unknown}），升级 0.8.6 后恢复检查"
  else
    add warn db.invariants "未找到对账 SQL（期望 $APP/infra/prod/sql/{reconcile,repair} 或仓库 scripts/db/{reconcile,repair}；设置 GUIWEI_RECONCILE_SQL_DIR/GUIWEI_REPAIR_SQL_DIR 可覆盖）"
  fi
elif ! ops_label_sql_verify "$RECONCILE_SQL_DIR" "$REPAIR_SQL_DIR"; then
  # fail-closed：固定清单 13 reconcile + 4 repair，缺失/多余任一文件都不得执行部分检查后报「0 违规」。
  if [ "$control_has_sql" = "yes" ]; then
    add fail db.invariants "控制面 SQL 不完整（capability bundle-db-sql；期望 13 reconcile + 4 repair）：$OPS_LABEL_SQL_PROBLEM"
  else
    add warn db.invariants "对账/补码 SQL 文件不完整（旧控制面或本机覆盖），未执行对账：$OPS_LABEL_SQL_PROBLEM"
  fi
else
  db_user=$(compose exec -T postgres printenv POSTGRES_USER 2>/dev/null | tr -d '[:space:]' || true)
  db_name=$(compose exec -T postgres printenv POSTGRES_DB 2>/dev/null | tr -d '[:space:]' || true)
  if [ -z "$db_user" ] || [ -z "$db_name" ]; then
    add fail db.invariants "无法读取 postgres 容器的 POSTGRES_USER/POSTGRES_DB"
  else
    # pre-0028（备份 schema < 0028）没有标签域：跳过 07a–07g 并记录原因，不判失败。
    codes_present=$(compose exec -T postgres psql -X -q -A -t -U "$db_user" -d "$db_name" \
      -c "select to_regclass('public.codes') is not null" 2>/dev/null | tr -d '[:space:]' || true)
    RECONCILE_FILES=()
    for sql_name in "${OPS_LABEL_RECONCILE_SQL_EXPECTED[@]}"; do
      if [ "$codes_present" != "t" ] && [ "${sql_name#07}" != "$sql_name" ]; then
        continue
      fi
      RECONCILE_FILES+=("$RECONCILE_SQL_DIR/$sql_name")
    done
    if [ "${#RECONCILE_FILES[@]}" -eq 0 ]; then
      add fail db.invariants "对账 SQL 列表为空：$RECONCILE_SQL_DIR"
    elif db_output=$(cat "${RECONCILE_FILES[@]}" \
        | PGOPTIONS='-c statement_timeout=30000 -c lock_timeout=5000' \
          compose exec -T postgres psql -X -q -A -t -F $'\t' -v ON_ERROR_STOP=1 -U "$db_user" -d "$db_name" -f - \
          2>"$TMP/db-invariants.log"); then
      if [ "$codes_present" != "t" ]; then
        add warn db.invariants "reconcile.skipped=label-domain(pre-0028)（${#RECONCILE_FILES[@]} 个文件；SQL 13+4 齐全）"
      fi
      if [ -n "$db_output" ]; then
        detail=$(printf '%s' "$db_output" | tr '\n\t' '  ' | cut -c1-300)
        add warn db.invariants "发现不变量差异（check=计数）：$detail"
      else
        add ok db.invariants "只读检查 0 违规（${#RECONCILE_FILES[@]} 个文件；13 reconcile + 4 repair 齐全）"
      fi
    else
      add fail db.invariants "对账 SQL 执行失败（见日志摘要：$(tail -1 "$TMP/db-invariants.log" | cut -c1-160)）"
    fi
  fi
fi

# systemd 单元：文件内容与模板一致；运行/启用状态按环境策略。
for suffix in "${OPS_UNIT_SUFFIXES[@]}"; do
  name=$(ops_unit_name "$suffix")
  rendered="$TMP/unit-$suffix"
  if ! ops_unit_render "$suffix" > "$rendered"; then
    add fail "unit_file.$name" "缺少模板 guiwei-$suffix"
    continue
  fi
  if [ ! -f "/etc/systemd/system/$name" ]; then
    add fail "unit_file.$name" "未安装"
  elif cmp -s "$rendered" "/etc/systemd/system/$name"; then
    add ok "unit_file.$name" "与模板一致"
  else
    add fail "unit_file.$name" "内容与模板不一致"
  fi
done

for suffix in "${OPS_ALWAYS_ENABLED_UNITS[@]}"; do
  name=$(ops_unit_name "$suffix")
  state=$(systemctl is-active "$name" 2>/dev/null || true)
  enabled=$(systemctl is-enabled "$name" 2>/dev/null || true)
  if [ "$state" = "active" ] && { [ "$enabled" = "enabled" ] || [ "$enabled" = "static" ]; }; then
    add ok "unit.$name" "active/$enabled"
  else
    add fail "unit.$name" "active=${state:-unknown} enabled=${enabled:-unknown}"
  fi
done

# systemd 单元使用数字 `Group=<api-gid>`：宿主必须能解析该 gid，否则 216/GROUP。
expected_gid=$(ops_api_gid)
api_group_name=$(getent group "$expected_gid" 2>/dev/null | cut -d: -f1 | head -1 || true)
if [ -n "$api_group_name" ]; then
  add ok api_group.gid "gid=$expected_gid（$api_group_name）"
else
  add fail api_group.gid "宿主机无 gid $expected_gid 的组映射：$(ops_unit_name ops-control.service) 将以 216/GROUP 失败；修复：groupadd --system --gid $expected_gid guiwei-api 后重启该单元（或运行 ops bootstrap）"
fi

# 本机控制代理：socket 必须存在、权限 660，且组与 api 容器运行组一致。
if [ -S "$OPS_CONTROL_SOCKET" ]; then
  socket_mode=$(stat -c %a "$OPS_CONTROL_SOCKET" 2>/dev/null || true)
  socket_gid=$(stat -c %g "$OPS_CONTROL_SOCKET" 2>/dev/null || true)
  if [ "$socket_mode" = "660" ] && [ "$socket_gid" = "$expected_gid" ]; then
    add ok control_socket "660 root:$expected_gid"
  else
    add fail control_socket "socket 权限/组不符：mode=${socket_mode:-unknown} gid=${socket_gid:-unknown}（期望 660 root:$expected_gid）"
  fi
else
  add fail control_socket "缺少控制代理 socket：$OPS_CONTROL_SOCKET（运行 ops bootstrap）"
fi

if ops_backup_units_enabled; then
  for suffix in "${OPS_BACKUP_TIMER_SUFFIXES[@]}"; do
    name=$(ops_unit_name "$suffix")
    state=$(systemctl is-active "$name" 2>/dev/null || true)
    enabled=$(systemctl is-enabled "$name" 2>/dev/null || true)
    if [ "$state" = "active" ] && [ "$enabled" = "enabled" ]; then
      add ok "unit.$name" "active/$enabled"
    else
      add fail "unit.$name" "active=${state:-unknown} enabled=${enabled:-unknown}"
    fi
  done
else
  for suffix in "${OPS_BACKUP_TIMER_SUFFIXES[@]}"; do
    name=$(ops_unit_name "$suffix")
    state=$(systemctl is-active "$name" 2>/dev/null || true)
    enabled=$(systemctl is-enabled "$name" 2>/dev/null || true)
    if [ "$state" != "active" ] && [ "$enabled" != "enabled" ]; then
      add ok "unit.$name" "按策略禁用（无可用备份链路）"
    else
      add fail "unit.$name" "不应启用（active=${state:-unknown} enabled=${enabled:-unknown}）"
    fi
  done
fi

# site/current 必须指向存在的目录；旧布局没有 releases.json 时只告警。
current_dir=$(readlink -e "$SITE/current" 2>/dev/null || true)
if [ -n "$current_dir" ] && [ -d "$current_dir" ]; then
  add ok site_current "$(basename "$current_dir")"
else
  add fail site_current "site/current 缺失或悬空"
fi
if [ -f "$SITE/releases.json" ]; then
  add ok site_manifest "releases.json"
else
  add warn site_manifest "缺少 releases.json（尚未按版本目录发布）"
fi
previous_links=$(find "$SITE" -maxdepth 1 -name 'previous-*' -type l 2>/dev/null | wc -l | tr -d '[:space:]')
if [ "$previous_links" -gt 0 ]; then add ok site_previous "$previous_links 个 previous 指针"; else add warn site_previous "无 previous 指针（回滚点需依赖当前版本目录）"; fi

# 媒体目录：应用容器固定 uid/gid 1000:1000；对象树目录若为 root 属主，worker 无法在
# 对应内容哈希前缀下 mkdir（真实 Run 会以 EACCES 失败）。只检查目录属主，不读取文件。
MEDIA_DIR="$GUIWEI_MEDIA_DIR"
if [ -d "$MEDIA_DIR" ]; then
  for sub in root objects tmp tmp/uploads; do
    case "$sub" in
      root) media_path="$MEDIA_DIR" ;;
      *) media_path="$MEDIA_DIR/$sub" ;;
    esac
    if [ ! -d "$media_path" ]; then
      add fail "media.$sub" "目录不存在：$media_path（运行 ops bootstrap）"
    elif [ "$(stat -c %u:%g "$media_path")" != "$OPS_APP_UID:$OPS_APP_GID" ]; then
      add fail "media.$sub" "owner=$(stat -c %u:%g "$media_path")（期望 $OPS_APP_UID:$OPS_APP_GID；运行 ops bootstrap）"
    else
      add ok "media.$sub" "owner=$OPS_APP_UID:$OPS_APP_GID"
    fi
  done
  wrong_dirs=$(find "$MEDIA_DIR" -type d \( ! -uid "$OPS_APP_UID" -o ! -gid "$OPS_APP_GID" \) -print 2>/dev/null | head -5 || true)
  if [ -n "$wrong_dirs" ]; then
    wrong_count=$(find "$MEDIA_DIR" -type d \( ! -uid "$OPS_APP_UID" -o ! -gid "$OPS_APP_GID" \) -print 2>/dev/null | wc -l | tr -d '[:space:]')
    add fail media.tree "$wrong_count 个目录非 $OPS_APP_UID:$OPS_APP_GID 属主（首个：$(printf '%s' "$wrong_dirs" | head -1)）；运行 ops bootstrap 修复"
  else
    add ok media.tree "对象/临时目录属主 $OPS_APP_UID:$OPS_APP_GID"
  fi
else
  add fail media.root "缺少媒体目录：$MEDIA_DIR（运行 ops bootstrap）"
fi

# 磁盘水位：df 口径 used/(used+avail)，阈值 75 告警 / 85 严重 / 88 阻断部署。
read -r DISK_TOTAL_KB DISK_USED_KB DISK_AVAIL_KB DISK_DF_PCT < <(ops_disk_df)
DISK_DETAIL="used=$((DISK_USED_KB / 1024 / 1024))GiB avail=$((DISK_AVAIL_KB / 1024 / 1024))GiB"
if [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_BLOCK_PERCENT" ]; then
  add fail disk "使用率 ${DISK_DF_PCT}%（${DISK_DETAIL}；≥${OPS_DISK_BLOCK_PERCENT}% 阻断部署：执行 ops gc --bundles --images 或扩容）"
elif [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_CRITICAL_PERCENT" ]; then
  add fail disk "使用率 ${DISK_DF_PCT}%（${DISK_DETAIL}；≥${OPS_DISK_CRITICAL_PERCENT}% 严重：尽快执行 ops gc --bundles --images）"
elif [ "${DISK_DF_PCT:-100}" -ge "$OPS_DISK_WARN_PERCENT" ]; then
  add warn disk "使用率 ${DISK_DF_PCT}%（${DISK_DETAIL}；≥${OPS_DISK_WARN_PERCENT}% 告警：建议 ops gc --bundles --images）"
else
  add ok disk "使用率 ${DISK_DF_PCT}%（${DISK_DETAIL}）"
fi
INODE_PCT=$(df -Pi "$ROOT" | awk 'NR==2{gsub(/%/,"",$5); print $5}')
if [ "${INODE_PCT:-100}" -ge 90 ]; then add fail inode "使用率 ${INODE_PCT}%"; elif [ "${INODE_PCT:-100}" -ge 80 ]; then add warn inode "使用率 ${INODE_PCT}%"; else add ok inode "使用率 ${INODE_PCT}%"; fi
MEM_AVAIL_KB=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
if [ "${MEM_AVAIL_KB:-0}" -lt 524288 ]; then add warn memory "可用 $((MEM_AVAIL_KB / 1024))MiB"; else add ok memory "可用 $((MEM_AVAIL_KB / 1024))MiB"; fi

# 发布产物构成：bundle 份数与字节、Docker 镜像可回收量；超出保留策略或可回收过多时告警。
read -r RELEASES_COUNT RELEASES_BYTES < <(releases_composition)
RELEASES_GIB=$(awk -v b="${RELEASES_BYTES:-0}" 'BEGIN{printf "%.2f", b / 1073741824}')
if [ "${RELEASES_COUNT:-0}" -gt $((OPS_GC_KEEP_RELEASES + 2)) ]; then
  add warn releases "bundle=${RELEASES_COUNT} 份/${RELEASES_GIB}GiB（超出保留策略 keep=${OPS_GC_KEEP_RELEASES}+2：执行 ops gc --bundles）"
else
  add ok releases "bundle=${RELEASES_COUNT} 份/${RELEASES_GIB}GiB（keep=${OPS_GC_KEEP_RELEASES}）"
fi
DOCKER_IMAGES=$(docker_composition)
if [ -n "$DOCKER_IMAGES" ]; then
  IMG_SIZE_RAW="${DOCKER_IMAGES%%|*}"
  IMG_RECLAIM_RAW="${DOCKER_IMAGES#*|}"
  IMG_RECLAIM="${IMG_RECLAIM_RAW%% *}"
  IMG_RECLAIM_BYTES=$(human_to_bytes "$IMG_RECLAIM")
  if [ "${IMG_RECLAIM_BYTES:-0}" -gt $((8 * 1024 * 1024 * 1024)) ]; then
    add warn docker_images "images=${IMG_SIZE_RAW} reclaimable=${IMG_RECLAIM_RAW}（>8GiB：执行 ops gc --images）"
  else
    add ok docker_images "images=${IMG_SIZE_RAW} reclaimable=${IMG_RECLAIM_RAW}"
  fi
else
  add warn docker_images "docker system df 不可用（运行面需 Docker）"
fi

# current release 的本地 bundle 必须存在，否则回滚点/审计链不完整。
CURRENT_SITE_TARGET=$(readlink -f "$SITE/current" 2>/dev/null || true)
CURRENT_VERSION=$(basename "${CURRENT_SITE_TARGET:-}")
if [ -n "$CURRENT_VERSION" ] && [ -d "$ROOT/releases/$CURRENT_VERSION" ]; then
  add ok release_current "current=$CURRENT_VERSION bundle 存在"
else
  add fail release_current "current=${CURRENT_VERSION:-unknown} 的 bundle 目录缺失（$ROOT/releases）"
fi

# API 回环契约：生产入口由服务器 ops 的宿主入口反代 127.0.0.1:3000，因此 api 必须在该
# 回环上回答 healthz/readyz 200；这里不探测公网入口、宿主 Caddy 或源站证书。
for endpoint in healthz readyz; do
  code=$(curl -sS --max-time 8 -o /dev/null -w '%{http_code}' "http://127.0.0.1:3000/$endpoint" 2>/dev/null || true)
  [ -n "$code" ] || code=000
  if [ "$code" = "200" ]; then add ok "api_loopback.$endpoint" "200"; else add fail "api_loopback.$endpoint" "HTTP $code（期望 127.0.0.1:3000 回环 200）"; fi
done

if [ "$OPS_ENV_OSS_ENABLED" = "1" ]; then
  # shellcheck source=_oss.sh
  source "$SCRIPT_DIR/_oss.sh"
  if oss_load_config >/dev/null 2>&1; then
    if oss_cmd ls "oss://$OSS_BUCKET/" --limited-num 1 >/dev/null 2>&1; then add ok oss "bucket 可访问"; else add fail oss "bucket 列举失败"; fi
  else
    add fail oss "OSS 未配置/凭据不可用"
  fi
else
  add warn oss "本环境未启用 OSS；备份/校验依赖隔离归档"
fi

if [ -f "$OPS_STATUS_FILE" ]; then
  AGE=$(python3 - "$OPS_STATUS_FILE" <<'PY'
import json, sys
from datetime import datetime, timezone
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    ts = datetime.strptime(data.get('generatedAt', ''), '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
    print(int((datetime.now(timezone.utc) - ts).total_seconds() // 60))
except Exception:
    print(99999)
PY
)
  if [ "${AGE:-99999}" -le 120 ]; then add ok status "status.json 新鲜（${AGE} 分钟前）"; else add warn status "status.json 已 ${AGE} 分钟未更新（ops-status.timer）"; fi
else
  add warn status "status.json 不存在（ops status）"
fi

for lock in .bootstrap.lock .deploy.lock .rollback.lock .backup.lock .restore.lock; do
  path="$OPS_DIR/$lock"
  [ -e "$path" ] || continue
  if flock -n "$path" true 2>/dev/null; then
    add ok "lock.$lock" "存在锁文件但未持有"
  else
    add warn "lock.$lock" "变更锁正在被持有"
  fi
done

FAIL_COUNT=$(awk -F'\t' '$1=="fail"' "$CHECKS" | wc -l | tr -d '[:space:]')
WARN_COUNT=$(awk -F'\t' '$1=="warn"' "$CHECKS" | wc -l | tr -d '[:space:]')
if [ "$JSON" -eq 1 ]; then
  python3 - "$CHECKS" "$FAIL_COUNT" "$WARN_COUNT" <<'PY'
import json, sys
rows = []
for line in open(sys.argv[1], encoding='utf-8'):
    status, name, detail = (line.rstrip('\n').split('\t') + ['', '', ''])[:3]
    if status:
        rows.append({'name': name, 'status': status, 'detail': detail})
print(json.dumps({'ok': int(sys.argv[2]) == 0, 'failures': int(sys.argv[2]), 'warnings': int(sys.argv[3]),
                  'checks': rows}, ensure_ascii=False, indent=2, sort_keys=True))
PY
else
  while IFS=$'\t' read -r status name detail; do
    case "$status" in
      ok) printf 'PASS  %-30s %s\n' "$name" "$detail" ;;
      warn) printf 'WARN  %-30s %s\n' "$name" "$detail" ;;
      fail) printf 'FAIL  %-30s %s\n' "$name" "$detail" ;;
    esac
  done < "$CHECKS"
  echo "RESULT: failures=$FAIL_COUNT warnings=$WARN_COUNT"
fi
[ "$FAIL_COUNT" -eq 0 ] || exit 1
