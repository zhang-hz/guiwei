#!/usr/bin/env bash
# 宿主 ops 环境身份与配置校验。
#
# 职责：定义 dev 与 production 两套环境的占位默认（主机、域名、目录、Compose
# 项目、secrets 路径、证书方式、CDN 配置）；真实身份由宿主环境文件提供。解析显式
# 环境选择，并在目标路径、域名、项目或本机环境标识与所选环境不一致时 fail-closed。
#
# 边界：不读取任何 secrets 值、不访问网络、不写主机、不执行命令；不负责命令参数解析、
# 帮助文案与运行面操作；不判断目标主机当前是否可达。
#
# 依赖方向：只能依赖 bash 内建与 coreutils；不得 source `_lib.sh` 或任何命令脚本。
# `ops.sh` 与 `_lib.sh` 反向依赖本文件；具体命令脚本只消费 `_lib.sh` 导出的变量。
#
# 关键不变量：
# - 环境值只来自宿主覆盖文件与本文件的占位表；`--env`/`OPS_ENV` 只能选择环境名，
#   不能覆盖主机、路径、域名或项目；宿主文件缺失时使用占位默认，只允许本地/测试操作；
# - 选择优先级为显式 `--env` > `OPS_ENV` > 本机标识文件；同时给出且冲突立即拒绝；
#   三者都没有时不猜测、不回退，直接拒绝；
# - 任一本地标识与所选环境不一致时退出 3；未知环境名按用法错误退出 2；
# - 摘要只输出环境名、路径、布尔与标识，不输出 secrets 内容。

# 退出码契约（与 ops.sh 一致；具体命令脚本通过 _lib.sh 复用）。
OPS_EXIT_OK=0
OPS_EXIT_FAIL=1
OPS_EXIT_USAGE=2
OPS_EXIT_ENV=3
OPS_EXIT_PREREQ=4

# 本机环境标识：bootstrap 写入，内容为环境名（dev 或 production）。
# 这是宿主协议常量，必须指向真实固定路径，不使用占位值。
OPS_ENV_IDENTITY_FILE="/etc/guiwei/ops-env"
# 目标根目录内的副本标识；用于发现“ops 指向了另一套目录”的错误。
OPS_ENV_ROOT_MARKER=".guiwei-environment"

ops_env_msg() { printf '%s [env] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }

ops_env_fail_usage() { ops_env_msg "ERROR: $*"; exit "$OPS_EXIT_USAGE"; }
ops_env_fail_env() { ops_env_msg "ERROR: $*"; exit "$OPS_EXIT_ENV"; }

# 判断参数是否为已知环境名。
ops_env_valid() {
  case "${1:-}" in
    dev|production) return 0 ;;
    *) return 1 ;;
  esac
}

# 宿主覆盖：真实身份只存在于宿主文件，仓库内只有占位默认。
# 调用方环境不能注入身份值；只有 GUIWEI_OPS_ENV_VALUES 能改变宿主文件位置。
_OPS_ENV_VALUE_KEYS="OPS_ENV_HOST OPS_ENV_DOMAIN OPS_ENV_BASE_URL OPS_ENV_ROOT OPS_ENV_PROJECT \
OPS_ENV_CERT_MODE OPS_ENV_UNIT_PREFIX OPS_ENV_CONFIG_DIR OPS_ENV_OSS_ENV_FILE \
OPS_ENV_OSS_ENABLED OPS_ENV_CDN_ENABLED OPS_ENV_CDN_DOMAIN OPS_ENV_CDN_ORIGIN \
OPS_ENV_CDN_PROFILE OPS_ENV_CDN_CERT_NAME OPS_ENV_ACME_EMAIL"
for _ops_env_key in $_OPS_ENV_VALUE_KEYS; do
  unset "$_ops_env_key"
done
unset _ops_env_key
OPS_ENV_VALUES_FILE="${GUIWEI_OPS_ENV_VALUES:-/etc/guiwei/ops-env-values.sh}"
if [ -r "$OPS_ENV_VALUES_FILE" ]; then
  # shellcheck disable=SC1090
  . "$OPS_ENV_VALUES_FILE"
fi

# 为环境名写入占位默认；宿主文件已在加载阶段写入同名变量时保留宿主值。
# 所有路径都是绝对路径；secrets 只出现路径，不出现内容。
ops_env_set_values() {
  local name="$1"
  OPS_ENV_NAME="$name"
  case "$name" in
    dev)
      OPS_ENV_HOST="${OPS_ENV_HOST:-192.0.2.51}"
      OPS_ENV_DOMAIN="${OPS_ENV_DOMAIN:-ab.invalid}"
      OPS_ENV_BASE_URL="${OPS_ENV_BASE_URL:-https://ab.invalid}"
      OPS_ENV_ROOT="${OPS_ENV_ROOT:-/srv/example}"
      OPS_ENV_PROJECT="${OPS_ENV_PROJECT:-example}"
      OPS_ENV_CERT_MODE="${OPS_ENV_CERT_MODE:-internal-ca}"
      OPS_ENV_UNIT_PREFIX="${OPS_ENV_UNIT_PREFIX:-guiwei}"
      OPS_ENV_CONFIG_DIR="${OPS_ENV_CONFIG_DIR:-/etc/example}"
      OPS_ENV_OSS_ENV_FILE="${OPS_ENV_OSS_ENV_FILE:-}"
      OPS_ENV_OSS_ENABLED="${OPS_ENV_OSS_ENABLED:-0}"
      OPS_ENV_CDN_ENABLED="${OPS_ENV_CDN_ENABLED:-0}"
      OPS_ENV_CDN_DOMAIN="${OPS_ENV_CDN_DOMAIN:-}"
      OPS_ENV_CDN_ORIGIN="${OPS_ENV_CDN_ORIGIN:-}"
      OPS_ENV_CDN_PROFILE="${OPS_ENV_CDN_PROFILE:-}"
      OPS_ENV_CDN_CERT_NAME="${OPS_ENV_CDN_CERT_NAME:-}"
      OPS_ENV_ACME_EMAIL="${OPS_ENV_ACME_EMAIL:-}"
      ;;
    production)
      OPS_ENV_HOST="${OPS_ENV_HOST:-203.0.113.10}"
      OPS_ENV_DOMAIN="${OPS_ENV_DOMAIN:-abcde.example.invalid}"
      OPS_ENV_BASE_URL="${OPS_ENV_BASE_URL:-https://abcde.example.invalid}"
      OPS_ENV_ROOT="${OPS_ENV_ROOT:-/srv/example-prod}"
      OPS_ENV_PROJECT="${OPS_ENV_PROJECT:-example-prod}"
      OPS_ENV_CERT_MODE="${OPS_ENV_CERT_MODE:-acme}"
      OPS_ENV_UNIT_PREFIX="${OPS_ENV_UNIT_PREFIX:-example-prod}"
      OPS_ENV_CONFIG_DIR="${OPS_ENV_CONFIG_DIR:-/etc/example-prod}"
      OPS_ENV_OSS_ENV_FILE="${OPS_ENV_OSS_ENV_FILE:-/etc/example-prod/backup-oss.env}"
      OPS_ENV_OSS_ENABLED="${OPS_ENV_OSS_ENABLED:-1}"
      OPS_ENV_CDN_ENABLED="${OPS_ENV_CDN_ENABLED:-1}"
      OPS_ENV_CDN_DOMAIN="${OPS_ENV_CDN_DOMAIN:-cdn.abcde.example.invalid}"
      OPS_ENV_CDN_ORIGIN="${OPS_ENV_CDN_ORIGIN:-abcde.example.invalid}"
      OPS_ENV_CDN_PROFILE="${OPS_ENV_CDN_PROFILE:-example-cdn}"
      OPS_ENV_CDN_CERT_NAME="${OPS_ENV_CDN_CERT_NAME:-cdn-cert}"
      OPS_ENV_ACME_EMAIL="${OPS_ENV_ACME_EMAIL:-ops@example.test}"
      ;;
    *)
      return 1
      ;;
  esac
  OPS_ENV_APP="$OPS_ENV_ROOT/app"
  OPS_ENV_SECRETS="$OPS_ENV_ROOT/secrets"
  OPS_ENV_SITE="$OPS_ENV_ROOT/site"
  OPS_ENV_DOCS="$OPS_ENV_ROOT/docs"
  OPS_ENV_OPS="$OPS_ENV_ROOT/ops"
  OPS_ENV_ENV_FILE="$OPS_ENV_ROOT/deploy.env"
  OPS_ENV_OSS_CONFIG="$OPS_ENV_SECRETS/ossutilconfig"
  OPS_ENV_CERT_DIR="/etc/letsencrypt/live/${OPS_ENV_CDN_CERT_NAME:-cdn-cert}"
  OPS_ENV_DB_ENV_FILE="$OPS_ENV_SECRETS/prod-db.env"
  OPS_ENV_API_ENV_FILE="$OPS_ENV_SECRETS/prod-api.env"
  OPS_ENV_RENDERER_ENV_FILE="$OPS_ENV_SECRETS/renderer.env"
  OPS_ENV_AI_ENV_FILE="$OPS_ENV_SECRETS/ai.env"
  return 0
}

# 校验固定表自身一致：路径在根目录下、项目与目录同名、入口与域名成组、CDN 配置成组。
# 固定表被误改时这里退出 3，避免带着半套身份继续执行。
ops_env_validate_values() {
  local key path
  for key in OPS_ENV_ROOT OPS_ENV_APP OPS_ENV_SECRETS OPS_ENV_SITE OPS_ENV_DOCS OPS_ENV_OPS OPS_ENV_ENV_FILE; do
    path="${!key:-}"
    [ -n "$path" ] || ops_env_fail_env "环境配置缺少 $key"
    case "$path" in
      /*) : ;;
      *) ops_env_fail_env "环境配置 $key 不是绝对路径：$path" ;;
    esac
  done
  [ "$OPS_ENV_APP" = "$OPS_ENV_ROOT/app" ] || ops_env_fail_env "app 目录与根目录不匹配"
  [ "$OPS_ENV_SECRETS" = "$OPS_ENV_ROOT/secrets" ] || ops_env_fail_env "secrets 目录与根目录不匹配"
  [ "$OPS_ENV_SITE" = "$OPS_ENV_ROOT/site" ] || ops_env_fail_env "site 目录与根目录不匹配"
  [ "$OPS_ENV_DOCS" = "$OPS_ENV_ROOT/docs" ] || ops_env_fail_env "docs 目录与根目录不匹配"
  [ "$OPS_ENV_OPS" = "$OPS_ENV_ROOT/ops" ] || ops_env_fail_env "ops 目录与根目录不匹配"
  [ "$OPS_ENV_ENV_FILE" = "$OPS_ENV_ROOT/deploy.env" ] || ops_env_fail_env "deploy.env 路径与根目录不匹配"
  [ "$OPS_ENV_PROJECT" = "$(basename "$OPS_ENV_ROOT")" ] \
    || ops_env_fail_env "Compose 项目与环境根目录不匹配：project=$OPS_ENV_PROJECT root=$OPS_ENV_ROOT"
  case "$OPS_ENV_PROJECT" in
    ''|*[!a-z0-9-]*) ops_env_fail_env "Compose 项目名不合法：$OPS_ENV_PROJECT" ;;
  esac
  case "$OPS_ENV_DOMAIN" in
    ''|.*|*..*|*[!a-z0-9.-]*) ops_env_fail_env "域名不合法：$OPS_ENV_DOMAIN" ;;
  esac
  case "$OPS_ENV_BASE_URL" in
    "https://$OPS_ENV_DOMAIN") : ;;
    *) ops_env_fail_env "入口 URL 与域名不匹配：url=$OPS_ENV_BASE_URL domain=$OPS_ENV_DOMAIN" ;;
  esac
  case "$OPS_ENV_HOST" in
    ''|*[!0-9A-Za-z.-]*) ops_env_fail_env "主机标识不合法：$OPS_ENV_HOST" ;;
  esac
  case "$OPS_ENV_CERT_MODE" in
    internal-ca|acme) : ;;
    *) ops_env_fail_env "证书方式不合法：$OPS_ENV_CERT_MODE" ;;
  esac
  case "$OPS_ENV_CDN_ENABLED" in
    0)
      [ -z "$OPS_ENV_CDN_DOMAIN" ] && [ -z "$OPS_ENV_CDN_ORIGIN" ] \
        || ops_env_fail_env "未启用 CDN 的环境不得配置 CDN 域名/源站"
      ;;
    1)
      [ -n "$OPS_ENV_CDN_DOMAIN" ] && [ -n "$OPS_ENV_CDN_ORIGIN" ] \
        || ops_env_fail_env "启用 CDN 的环境必须同时配置域名与源站"
      ;;
    *) ops_env_fail_env "CDN 启用标记不合法：$OPS_ENV_CDN_ENABLED" ;;
  esac
  return 0
}

# 读取本机标识文件；不存在视为未安装。内容不是已知环境名或与所选环境不一致时拒绝。
_ops_env_check_identity_file() {
  local file="$1" expected="$2" content
  [ -e "$file" ] || return 0
  [ -f "$file" ] && [ -r "$file" ] || ops_env_fail_env "环境标识不可读：$file"
  content=$(tr -d '[:space:]' < "$file" 2>/dev/null || true)
  [ -n "$content" ] || ops_env_fail_env "环境标识为空：$file"
  ops_env_valid "$content" || ops_env_fail_env "环境标识内容不是已知环境：$file"
  [ "$content" = "$expected" ] \
    || ops_env_fail_env "本地环境标识与所选环境不一致：file=$file marker=$content selected=$expected"
}

# 解析环境选择并写入 OPS_ENV_*；成功返回 0，任何不确定都退出。
# 显式选择由 ops.sh 通过 OPS_ENV_SELECTED 传入；OPS_ENV 是调用方环境变量。
ops_env_resolve() {
  local selected="${OPS_ENV_SELECTED:-}" from_var="${OPS_ENV:-}"
  if [ -n "$selected" ] && [ -n "$from_var" ] && [ "$selected" != "$from_var" ]; then
    ops_env_fail_env "环境选择冲突：--env=$selected OPS_ENV=$from_var"
  fi
  [ -n "$selected" ] || selected="$from_var"

  if [ -z "$selected" ] && [ -f "$OPS_ENV_IDENTITY_FILE" ]; then
    selected=$(tr -d '[:space:]' < "$OPS_ENV_IDENTITY_FILE" 2>/dev/null || true)
    ops_env_valid "$selected" \
      || ops_env_fail_env "环境标识内容不是已知环境：$OPS_ENV_IDENTITY_FILE"
  fi
  if [ -z "$selected" ]; then
    ops_env_fail_env "无法确定目标环境：请使用 --env dev|production、设置 OPS_ENV，或先由 bootstrap 写入 $OPS_ENV_IDENTITY_FILE"
  fi
  ops_env_valid "$selected" \
    || ops_env_fail_usage "未知环境：$selected（允许 dev|production）"

  ops_env_set_values "$selected" || ops_env_fail_usage "未知环境：$selected（允许 dev|production）"
  ops_env_validate_values
  _ops_env_check_identity_file "$OPS_ENV_IDENTITY_FILE" "$selected"
  _ops_env_check_identity_file "$OPS_ENV_ROOT/$OPS_ENV_ROOT_MARKER" "$selected"

  export OPS_ENV_NAME OPS_ENV_HOST OPS_ENV_DOMAIN OPS_ENV_BASE_URL OPS_ENV_ROOT
  export OPS_ENV_APP OPS_ENV_PROJECT OPS_ENV_SECRETS OPS_ENV_SITE OPS_ENV_DOCS OPS_ENV_OPS
  export OPS_ENV_ENV_FILE OPS_ENV_CERT_MODE OPS_ENV_UNIT_PREFIX OPS_ENV_CONFIG_DIR
  export OPS_ENV_OSS_ENV_FILE OPS_ENV_OSS_CONFIG OPS_ENV_OSS_ENABLED
  export OPS_ENV_CDN_ENABLED OPS_ENV_CDN_DOMAIN OPS_ENV_CDN_ORIGIN OPS_ENV_CDN_PROFILE
  export OPS_ENV_CDN_CERT_NAME OPS_ENV_CERT_DIR OPS_ENV_ACME_EMAIL
  export OPS_ENV_DB_ENV_FILE OPS_ENV_API_ENV_FILE OPS_ENV_RENDERER_ENV_FILE OPS_ENV_AI_ENV_FILE
  return 0
}

# 断言一个目标事实与所选环境一致；用于切换主机/路径前的显式核对。
# 用法：ops_env_assert <host|domain|base-url|root|app|project|secrets|site|ops|env-file|cert-mode|cdn-domain|cdn-origin|unit-prefix> <值>
ops_env_assert() {
  local field="${1:-}" actual="${2:-}" expected="" label
  case "$field" in
    host) expected="$OPS_ENV_HOST"; label="主机" ;;
    domain) expected="$OPS_ENV_DOMAIN"; label="域名" ;;
    base-url) expected="$OPS_ENV_BASE_URL"; label="入口 URL" ;;
    root) expected="$OPS_ENV_ROOT"; label="根目录" ;;
    app) expected="$OPS_ENV_APP"; label="应用目录" ;;
    project) expected="$OPS_ENV_PROJECT"; label="Compose 项目" ;;
    secrets) expected="$OPS_ENV_SECRETS"; label="secrets 目录" ;;
    site) expected="$OPS_ENV_SITE"; label="站点目录" ;;
    ops) expected="$OPS_ENV_OPS"; label="ops 目录" ;;
    env-file) expected="$OPS_ENV_ENV_FILE"; label="deploy.env" ;;
    cert-mode) expected="$OPS_ENV_CERT_MODE"; label="证书方式" ;;
    cdn-domain) expected="$OPS_ENV_CDN_DOMAIN"; label="CDN 域名" ;;
    cdn-origin) expected="$OPS_ENV_CDN_ORIGIN"; label="CDN 源站" ;;
    unit-prefix) expected="$OPS_ENV_UNIT_PREFIX"; label="systemd 单元前缀" ;;
    *) ops_env_fail_usage "未知环境字段：$field" ;;
  esac
  [ "$actual" = "$expected" ] \
    || ops_env_fail_env "$label 与所选环境不一致：expected=$expected actual=$actual env=$OPS_ENV_NAME"
  return 0
}

# 人类可读摘要：只含环境名、主机/域名/项目、路径与能力开关，不含 secrets 内容。
ops_env_summary() {
  cat <<EOF
环境：$OPS_ENV_NAME
主机：$OPS_ENV_HOST
域名：$OPS_ENV_DOMAIN
入口：$OPS_ENV_BASE_URL
Compose 项目：$OPS_ENV_PROJECT
根目录：$OPS_ENV_ROOT
应用目录：$OPS_ENV_APP
站点目录：$OPS_ENV_SITE
secrets 目录：$OPS_ENV_SECRETS
ops 目录：$OPS_ENV_OPS
证书方式：$OPS_ENV_CERT_MODE
systemd 单元前缀：$OPS_ENV_UNIT_PREFIX
OSS 备份：$([ "$OPS_ENV_OSS_ENABLED" = 1 ] && echo enabled || echo disabled)
CDN：$([ "$OPS_ENV_CDN_ENABLED" = 1 ] && echo enabled || echo disabled)
CDN 域名：${OPS_ENV_CDN_DOMAIN:-none}
CDN 源站：${OPS_ENV_CDN_ORIGIN:-none}
环境标识：$OPS_ENV_IDENTITY_FILE
EOF
}

# 机器可读摘要；字段与 ops_env_summary 一一对应，不含 secrets 内容。
ops_env_summary_json() {
  printf '{\n'
  printf '  "environment": "%s",\n' "$OPS_ENV_NAME"
  printf '  "host": "%s",\n' "$OPS_ENV_HOST"
  printf '  "domain": "%s",\n' "$OPS_ENV_DOMAIN"
  printf '  "baseUrl": "%s",\n' "$OPS_ENV_BASE_URL"
  printf '  "project": "%s",\n' "$OPS_ENV_PROJECT"
  printf '  "root": "%s",\n' "$OPS_ENV_ROOT"
  printf '  "app": "%s",\n' "$OPS_ENV_APP"
  printf '  "site": "%s",\n' "$OPS_ENV_SITE"
  printf '  "secrets": "%s",\n' "$OPS_ENV_SECRETS"
  printf '  "ops": "%s",\n' "$OPS_ENV_OPS"
  printf '  "certMode": "%s",\n' "$OPS_ENV_CERT_MODE"
  printf '  "unitPrefix": "%s",\n' "$OPS_ENV_UNIT_PREFIX"
  printf '  "ossEnabled": %s,\n' "$([ "$OPS_ENV_OSS_ENABLED" = 1 ] && echo true || echo false)"
  printf '  "cdnEnabled": %s,\n' "$([ "$OPS_ENV_CDN_ENABLED" = 1 ] && echo true || echo false)"
  printf '  "cdnDomain": "%s",\n' "$OPS_ENV_CDN_DOMAIN"
  printf '  "cdnOrigin": "%s",\n' "$OPS_ENV_CDN_ORIGIN"
  printf '  "identityFile": "%s"\n' "$OPS_ENV_IDENTITY_FILE"
  printf '}\n'
}
