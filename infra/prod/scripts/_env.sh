#!/usr/bin/env bash
# 宿主 ops 环境身份与配置校验。
#
# 职责：定义 dev 与 production 两套环境的占位默认（主机、域名、目录、Compose
# 项目、secrets 路径、证书方式、CDN 配置）；真实身份由宿主环境文件提供。解析显式
# 环境选择，并在目标路径、域名、项目或本机环境标识与所选环境不一致时 fail-closed。
# 另提供 production 写命令的宿主身份守卫。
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
# - values 文件只在存在、可读且非空时 source；`GUIWEI_OPS_ENV_VALUES` 显式给出但路径
#   不存在/不可读/是目录时置 `OPS_ENV_VALUES_ERROR`，`ops_env_resolve` 在开头退出 3，
#   不静默回落到占位默认；`/dev/null` 是显式“无身份”的测试隔离，允许且 `LOADED=0`；
# - `OPS_ENV_VALUES_LOADED` 只在文件至少非空显式赋值一个身份键时为 1；
#   `OPS_ENV_VALUES_PROVIDED` 记录文件非空显式赋值的键，空值与占位默认都不计入；
#   CDN 关闭时 CDN 域名/源站等占位默认不生效，显式空值保持为空，避免“未启用 CDN”
#   被误判成“配置了 CDN”；
# - `ops_env_require_production_identity` 只在 `OPS_ENV_NAME=production` 时生效：要求
#   values 文件已加载且必需身份键全部由文件显式赋值（CDN 组在启用时必需），
#   `OPS_ENV_OSS_ENABLED` 必须为 1；缺失时列出键名并退出 3，OSS 未启用或启用标记
#   非法同样退出 3；dev 直接放行；`/dev/null` 在 production 写命令上必须被拒绝；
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
OPS_ENV_IDENTITY_FILE="/etc/example/ops-env"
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

# values 文件加载事实：路径、是否加载、错误与文件显式赋值过的键。
# LOADED=0 表示“没有可用的宿主身份”（文件缺失、为空、只有注释或不是普通文件），
# 此时 ops_env_set_values 使用占位默认；这是只读/本地测试可用的状态，也是 production
# 写命令必须拒绝的状态。
OPS_ENV_VALUES_FILE="/etc/example/ops-env-values.sh"
OPS_ENV_VALUES_EXPLICIT=0
if [ -n "${GUIWEI_OPS_ENV_VALUES:-}" ]; then
  OPS_ENV_VALUES_FILE="$GUIWEI_OPS_ENV_VALUES"
  OPS_ENV_VALUES_EXPLICIT=1
fi
OPS_ENV_VALUES_LOADED=0
OPS_ENV_VALUES_ERROR=""
OPS_ENV_VALUES_PROVIDED=""

# 加载宿主 values 文件，并记录加载事实。
#
# 规则：只有普通文件、可读且非空才 source；显式指定的路径不存在/不可读/是目录时记录
# OPS_ENV_VALUES_ERROR，由 ops_env_resolve 在解析开头拒绝，绝不回落到占位默认。
# 非普通文件（例如 /dev/null）不 source，作为显式“无身份”的测试隔离使用。
_ops_env_values_load() {
  if [ "$OPS_ENV_VALUES_EXPLICIT" -eq 1 ]; then
    if [ ! -e "$OPS_ENV_VALUES_FILE" ]; then
      OPS_ENV_VALUES_ERROR="宿主 values 文件不存在：$OPS_ENV_VALUES_FILE（来自 GUIWEI_OPS_ENV_VALUES）"
      return 0
    fi
    if [ -d "$OPS_ENV_VALUES_FILE" ]; then
      OPS_ENV_VALUES_ERROR="宿主 values 路径是目录：$OPS_ENV_VALUES_FILE（来自 GUIWEI_OPS_ENV_VALUES）"
      return 0
    fi
    if [ ! -r "$OPS_ENV_VALUES_FILE" ]; then
      OPS_ENV_VALUES_ERROR="宿主 values 文件不可读：$OPS_ENV_VALUES_FILE（来自 GUIWEI_OPS_ENV_VALUES）"
      return 0
    fi
  fi
  if [ ! -f "$OPS_ENV_VALUES_FILE" ] || [ ! -s "$OPS_ENV_VALUES_FILE" ]; then
    return 0
  fi
  # shellcheck disable=SC1090
  . "$OPS_ENV_VALUES_FILE"
  local key
  for key in $_OPS_ENV_VALUE_KEYS; do
    # 身份键在 source 前已全部 unset；只有非空显式赋值才算身份，空值不算，
    # 否则空值会被后续占位默认覆盖后绕过生产守卫。
    if [ -n "${!key:-}" ]; then
      OPS_ENV_VALUES_PROVIDED="${OPS_ENV_VALUES_PROVIDED}${OPS_ENV_VALUES_PROVIDED:+ }$key"
    fi
  done
  [ -z "$OPS_ENV_VALUES_PROVIDED" ] || OPS_ENV_VALUES_LOADED=1
  return 0
}
_ops_env_values_load

# 判断某个身份键是否由宿主 values 文件显式赋值（占位默认不算）。内部使用。
_ops_env_value_provided() {
  local key="${1:-}"
  [ -n "$key" ] || return 1
  case " $OPS_ENV_VALUES_PROVIDED " in
    *" $key "*) return 0 ;;
    *) return 1 ;;
  esac
}

# production 写命令的宿主身份守卫。
#
# 只在 OPS_ENV_NAME=production 时生效：要求 values 文件至少非空显式赋值一个身份键，并且
# 写路径依赖的身份键（CDN 组在启用时）全部由文件非空显式提供；缺失时列出键名并退出 3，
# 指向示例文件。dev 直接放行；/dev/null 或默认路径缺失在 production 上因 LOADED=0 一律拒绝。
# 调用方必须在解析环境之后、任何写操作之前调用（运维脚本经 ops.sh 的 runtime_env_write）。
ops_env_require_production_identity() {
  [ "${OPS_ENV_NAME:-}" = "production" ] || return 0
  if [ "$OPS_ENV_VALUES_LOADED" -ne 1 ]; then
    ops_env_fail_env "production 写命令需要已加载的宿主 values 文件：${OPS_ENV_VALUES_FILE} 缺失、为空或未显式提供身份键；示例见 infra/prod/ops-env-values.sh.example"
  fi
  local pairs pair key var missing=""
  pairs="HOST:OPS_ENV_HOST DOMAIN:OPS_ENV_DOMAIN BASE_URL:OPS_ENV_BASE_URL \
ROOT:OPS_ENV_ROOT PROJECT:OPS_ENV_PROJECT CERT_MODE:OPS_ENV_CERT_MODE \
UNIT_PREFIX:OPS_ENV_UNIT_PREFIX CONFIG_DIR:OPS_ENV_CONFIG_DIR \
OSS_ENV_FILE:OPS_ENV_OSS_ENV_FILE OSS_ENABLED:OPS_ENV_OSS_ENABLED \
CDN_ENABLED:OPS_ENV_CDN_ENABLED ACME_EMAIL:OPS_ENV_ACME_EMAIL"
  if [ "${OPS_ENV_CDN_ENABLED:-}" = "1" ]; then
    pairs="$pairs CDN_DOMAIN:OPS_ENV_CDN_DOMAIN CDN_ORIGIN:OPS_ENV_CDN_ORIGIN \
CDN_PROFILE:OPS_ENV_CDN_PROFILE CDN_CERT_NAME:OPS_ENV_CDN_CERT_NAME"
  fi
  for pair in $pairs; do
    key="${pair%%:*}"
    var="${pair#*:}"
    if ! _ops_env_value_provided "$var" || [ -z "${!var:-}" ]; then
      missing="${missing}${missing:+ }$key"
    fi
  done
  [ -z "$missing" ] \
    || ops_env_fail_env "production 写命令缺少宿主身份键：$missing；必须在 $OPS_ENV_VALUES_FILE 中显式赋值（变量名 OPS_ENV_<键>，示例见 infra/prod/ops-env-values.sh.example）"
  # production 的唯一权威备份在 OSS；OSS 关闭会让备份链路退化为隔离本地归档，
  # 生产写命令不得在这种身份下执行（非法值同样在此拒绝）。
  [ "${OPS_ENV_OSS_ENABLED:-}" = "1" ] \
    || ops_env_fail_env "production 写命令要求 OPS_ENV_OSS_ENABLED=1（OSS 是唯一权威备份存储；当前值：${OPS_ENV_OSS_ENABLED:-空}）"
  return 0
}

# 为环境名写入占位默认；宿主文件已在加载阶段写入同名变量时保留宿主值。
# 身份键默认只在变量“未赋值”时生效（`${VAR-default}`）：显式空值保持为空，
# 交给 ops_env_validate_values 拒绝，避免空值被占位默认覆盖后绕过生产身份守卫。
# 所有路径都是绝对路径；secrets 只出现路径，不出现内容。
ops_env_set_values() {
  local name="$1"
  OPS_ENV_NAME="$name"
  case "$name" in
    dev)
      OPS_ENV_HOST="${OPS_ENV_HOST-192.0.2.51}"
      OPS_ENV_DOMAIN="${OPS_ENV_DOMAIN-ab.invalid}"
      OPS_ENV_BASE_URL="${OPS_ENV_BASE_URL-https://ab.invalid}"
      OPS_ENV_ROOT="${OPS_ENV_ROOT-/srv/example}"
      OPS_ENV_PROJECT="${OPS_ENV_PROJECT-example}"
      OPS_ENV_CERT_MODE="${OPS_ENV_CERT_MODE-internal-ca}"
      OPS_ENV_UNIT_PREFIX="${OPS_ENV_UNIT_PREFIX-guiwei}"
      OPS_ENV_CONFIG_DIR="${OPS_ENV_CONFIG_DIR-/etc/example}"
      OPS_ENV_OSS_ENV_FILE="${OPS_ENV_OSS_ENV_FILE-}"
      OPS_ENV_OSS_ENABLED="${OPS_ENV_OSS_ENABLED-0}"
      OPS_ENV_CDN_ENABLED="${OPS_ENV_CDN_ENABLED-0}"
      OPS_ENV_CDN_DOMAIN="${OPS_ENV_CDN_DOMAIN-}"
      OPS_ENV_CDN_ORIGIN="${OPS_ENV_CDN_ORIGIN-}"
      OPS_ENV_CDN_PROFILE="${OPS_ENV_CDN_PROFILE-}"
      OPS_ENV_CDN_CERT_NAME="${OPS_ENV_CDN_CERT_NAME-}"
      OPS_ENV_ACME_EMAIL="${OPS_ENV_ACME_EMAIL-}"
      ;;
    production)
      OPS_ENV_HOST="${OPS_ENV_HOST-203.0.113.10}"
      OPS_ENV_DOMAIN="${OPS_ENV_DOMAIN-abcde.example.invalid}"
      OPS_ENV_BASE_URL="${OPS_ENV_BASE_URL-https://abcde.example.invalid}"
      OPS_ENV_ROOT="${OPS_ENV_ROOT-/srv/example-prod}"
      OPS_ENV_PROJECT="${OPS_ENV_PROJECT-example-prod}"
      OPS_ENV_CERT_MODE="${OPS_ENV_CERT_MODE-acme}"
      OPS_ENV_UNIT_PREFIX="${OPS_ENV_UNIT_PREFIX-example-prod}"
      OPS_ENV_CONFIG_DIR="${OPS_ENV_CONFIG_DIR-/etc/example-prod}"
      OPS_ENV_OSS_ENV_FILE="${OPS_ENV_OSS_ENV_FILE-/etc/example-prod/backup-oss.env}"
      OPS_ENV_OSS_ENABLED="${OPS_ENV_OSS_ENABLED-1}"
      # CDN 关闭时不得用占位域名补空：显式空值必须保持为空，否则 CDN 组校验会把
      # “未启用 CDN”判成“配置了 CDN 域名”。只有启用 CDN 才使用占位默认。
      OPS_ENV_CDN_ENABLED="${OPS_ENV_CDN_ENABLED-1}"
      if [ "$OPS_ENV_CDN_ENABLED" = "1" ]; then
        OPS_ENV_CDN_DOMAIN="${OPS_ENV_CDN_DOMAIN-cdn.abcde.example.invalid}"
        OPS_ENV_CDN_ORIGIN="${OPS_ENV_CDN_ORIGIN-abcde.example.invalid}"
        OPS_ENV_CDN_PROFILE="${OPS_ENV_CDN_PROFILE-example-cdn}"
        OPS_ENV_CDN_CERT_NAME="${OPS_ENV_CDN_CERT_NAME-cdn-cert}"
      else
        OPS_ENV_CDN_DOMAIN="${OPS_ENV_CDN_DOMAIN-}"
        OPS_ENV_CDN_ORIGIN="${OPS_ENV_CDN_ORIGIN-}"
        OPS_ENV_CDN_PROFILE="${OPS_ENV_CDN_PROFILE-}"
        OPS_ENV_CDN_CERT_NAME="${OPS_ENV_CDN_CERT_NAME-}"
      fi
      OPS_ENV_ACME_EMAIL="${OPS_ENV_ACME_EMAIL-ops@example.test}"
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
  OPS_ENV_CERT_DIR="/etc/letsencrypt/live/${OPS_ENV_CDN_CERT_NAME-cdn-cert}"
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
  case "$OPS_ENV_CONFIG_DIR" in
    '') : ;;
    /*) : ;;
    *) ops_env_fail_env "配置目录不是绝对路径：$OPS_ENV_CONFIG_DIR" ;;
  esac
  case "$OPS_ENV_OSS_ENV_FILE" in
    '') : ;;
    /*) : ;;
    *) ops_env_fail_env "OSS 配置文件不是绝对路径：$OPS_ENV_OSS_ENV_FILE" ;;
  esac
  case "$OPS_ENV_UNIT_PREFIX" in
    ''|[!a-z0-9]*|*[!a-z0-9-]*) ops_env_fail_env "systemd 单元前缀不合法：$OPS_ENV_UNIT_PREFIX" ;;
  esac
  if [ "$OPS_ENV_CERT_MODE" = "acme" ]; then
    case "$OPS_ENV_ACME_EMAIL" in
      *@*) : ;;
      *) ops_env_fail_env "ACME 邮箱必须非空且包含 @：$OPS_ENV_ACME_EMAIL" ;;
    esac
  fi
  case "$OPS_ENV_OSS_ENABLED" in
    0|1) : ;;
    *) ops_env_fail_env "OSS 启用标记不合法：$OPS_ENV_OSS_ENABLED（只允许 0 或 1）" ;;
  esac
  case "$OPS_ENV_CDN_ENABLED" in
    0)
      [ -z "$OPS_ENV_CDN_DOMAIN" ] && [ -z "$OPS_ENV_CDN_ORIGIN" ] \
        || ops_env_fail_env "未启用 CDN 的环境不得配置 CDN 域名/源站"
      ;;
    1)
      [ -n "$OPS_ENV_CDN_DOMAIN" ] && [ -n "$OPS_ENV_CDN_ORIGIN" ] \
        || ops_env_fail_env "启用 CDN 的环境必须同时配置域名与源站"
      [ -n "$OPS_ENV_CDN_PROFILE" ] && [ -n "$OPS_ENV_CDN_CERT_NAME" ] \
        || ops_env_fail_env "启用 CDN 的环境必须同时配置配置档案与证书名"
      case "$OPS_ENV_CDN_DOMAIN" in
        ''|.*|*..*|*[!a-z0-9.-]*) ops_env_fail_env "CDN 域名不合法：$OPS_ENV_CDN_DOMAIN" ;;
      esac
      case "$OPS_ENV_CDN_ORIGIN" in
        ''|.*|*..*|*[!a-z0-9.-]*) ops_env_fail_env "CDN 源站域名不合法：$OPS_ENV_CDN_ORIGIN" ;;
      esac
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
  # 显式指定的宿主 values 路径不可用时不得继续：占位默认只允许只读/本地测试，
  # 但“显式给了错误路径”是配置错误，必须在任何命令写路径之前拒绝。
  if [ -n "$OPS_ENV_VALUES_ERROR" ]; then
    ops_env_fail_env "$OPS_ENV_VALUES_ERROR"
  fi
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
