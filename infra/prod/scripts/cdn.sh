#!/usr/bin/env bash
# 目标环境 CDN 能力入口：生产走阿里云，未启用 CDN 的 dev 走本地配置模拟（只读）。
#
# 背景：CDN 源站=主站域名，分发站点带内容 hash 的 `/assets/**` 与公开媒体/模型资产
# `/api/v1/cdn/**`；入口 index.html / sw.js / manifest / posters 留在主站。源站为 HTTPS，
# 回源需 443 且回源 Host/SNI 必须为主站域名；`/assets/*` 需 CORS 放行主站 Origin。
#
# 职责：按环境选择 provider（production=aliyun，dev=local-simulation），执行固定动作
# `status`/`verify`/`cert-status` 与受控变更 `set-origin`/`set-cache`/`cert-issue`/
# `cert-deploy`/`cert-renew`/`refresh`；变更后把配置摘要写入 `ops/cdn.json`。
#
# 边界：只操作 CDN 域名配置，不删除域名、不改 DNS；dev/无凭据时只输出本地配置与模拟校验，
# 不访问生产 CDN、不伪造生产成功、不强制续期证书；凭据只从 root-only secrets 读取且不打印。
#
# 依赖方向：`_env.sh` → `_lib.sh` → 本脚本；由 `ops.sh` 按固定动作白名单分派，不反向调用
# 公开入口。`ops-cert-status.sh` 只被本脚本与 `ops status` 读取，不反向依赖 CDN API。
#
# 关键不变量：
# - 固定动作白名单；未知动作退出 2；dev 变更动作退出 4（前置条件），只读动作退出 0；
# - CDN 分发 `/assets/**` 与公开媒体/模型资产 `/api/v1/cdn/**`；源站必须为主站域名；
#   回源端口/Host/SNI 成组更新；
# - 缓存规则权重越大优先级越高、具体路径高于兜底 `/`；同一配置重复执行摘要不变（幂等证据）；
# - 入口资源引用统一经 `cdn-asset-url.py` 解析：绝对 URL 只校验并提取路径，不再拼接 CDN
#   域名；相对路径按 CDN 基址拼接；空值/跨主机/非 `/assets/` 引用 fail-closed；
# - 证书动作只使用 root-only 证书文件，不把证书或私钥写入日志。
#
# 用法：cdn.sh status|verify|cert-status|set-origin|set-cache|cert-issue|cert-deploy|cert-renew|refresh <url...>
set -euo pipefail
SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=_lib.sh
source "$SCRIPT_DIR/_lib.sh"
needs_root

ACTION="${1:-}"
[ -n "$ACTION" ] || { sed -n '2,30p' "${BASH_SOURCE[0]}"; exit 2; }
[ "$#" -gt 0 ] && shift

# `/assets/**` 与 `/api/v1/cdn/**` 是 CDN 的稳定分发范围；缓存规则与证书策略同属 profile，
# 参与幂等摘要。
ASSET_SCOPE="/assets/"
# 公开媒体/模型资产的内容寻址 URL 前缀：fileId 为 UUID、模型资产为 sha256，均不可枚举；
# 与 `/assets/` 一样按一年 immutable 缓存，权重低 1 以保持 `/assets/` 的既有优先级。
MEDIA_SCOPE="/api/v1/cdn/"
# 缓存规则表（含权重）由同目录 Python 模块维护：阿里云权重数值越大优先级越高，具体路径
# 必须高于兜底 `/`。profile、写入载荷、回读对账与摘要都从同一张表派生，禁止在 shell 里
# 另写一份权重，避免再次出现路径优先级倒置。
CDN_RULES_PY="$SCRIPT_DIR/cdn-cache-rules.py"
cdn_cache_rules_profile() { python3 "$CDN_RULES_PY" profile; }
cdn_cache_rules_functions() { python3 "$CDN_RULES_PY" functions; }
cdn_cache_rules_summary() { python3 "$CDN_RULES_PY" summary; }
cdn_cache_rules_weights() { python3 "$CDN_RULES_PY" weights; }
CACHE_RULES=$(cdn_cache_rules_profile)

# CDN 动作的临时目录统一由 EXIT trap 清理；回读/对账文件不写入 ops 状态目录。
# 变更/校验动作在退出时写一条脱敏审计（只读动作不写），成功与失败都记录。
CDN_TMP_DIR=""
CDN_AUDIT=0
case "$ACTION" in
  verify|set-origin|set-cache|cert-issue|cert-deploy|cert-renew|refresh) CDN_AUDIT=1 ;;
esac
cdn_cleanup() {
  local rc=$?
  [ -z "$CDN_TMP_DIR" ] || rm -rf "$CDN_TMP_DIR"
  if [ "$CDN_AUDIT" -eq 1 ]; then
    if [ "$rc" -eq 0 ]; then
      ops_audit_append "cdn.$ACTION" success "provider=$(cdn_provider_name)" "" || true
    else
      ops_audit_append "cdn.$ACTION" failure "provider=$(cdn_provider_name) exit=$rc" "" || true
    fi
  fi
}
trap cdn_cleanup EXIT
cdn_tmp_prepare() { CDN_TMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/example-cdn.XXXXXX"); }

cdn_provider_name() {
  if [ "$OPS_ENV_CDN_ENABLED" = "1" ]; then
    printf 'aliyun\n'
  else
    printf 'local-simulation\n'
  fi
}

cdn_require_enabled() {
  [ "$OPS_ENV_CDN_ENABLED" = "1" ] \
    || die_prereq "CDN 未在 $OPS_ENV_NAME 环境启用且无生产凭据：该动作只允许在已启用 CDN 的公网环境执行"
}

# 从当前站点入口解析首个 /assets/ 资源引用（站内路径或 CDN 绝对 URL）；找不到返回 1。
cdn_first_asset() {
  local path=""
  [ -f "$SITE/current/index.html" ] || return 1
  path=$(grep -oE '(src|href)="/assets/[^"]+"' "$SITE/current/index.html" 2>/dev/null | head -1 | sed -E 's/.*="([^"]+)"/\1/' || true)
  [ -n "$path" ] || path=$(grep -oE '(src|href)="https?://[^"]*/assets/[^"]+"' "$SITE/current/index.html" 2>/dev/null | head -1 | sed -E 's/.*="([^"]+)"/\1/' || true)
  [ -n "$path" ] || return 1
  printf '%s\n' "$path"
}

# 入口资源引用统一解析：绝对 URL 只校验协议/主机并提取 path，不再拼接 CDN 域名；
# 相对路径按给定基址拼接。规则由 `cdn-asset-url.py` 单点维护，verify 与回源自检共用，
# 禁止在 shell 里另写一份域名拼接逻辑。
CDN_ASSET_URL_PY="$SCRIPT_DIR/cdn-asset-url.py"
# CDN 缓存验收断言（状态/编码/命中/Age/摘要）由独立模块维护，便于不在生产环境时测试规则。
CDN_VERIFY_PY="$SCRIPT_DIR/cdn-verify.py"
cdn_asset_path() { python3 "$CDN_ASSET_URL_PY" path "$1"; }
cdn_asset_url() { python3 "$CDN_ASSET_URL_PY" url --base "$1" "$2"; }

# 校验站点资源是否带内容 hash（不可变缓存的前提）；失败返回 1。
cdn_validate_asset_hash() {
  local path="$1"
  printf '%s' "$path" | grep -Eq '^/assets/.+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$'
}

# 输出配置档案 JSON（不含凭据）；用于本地模拟、幂等摘要和生产配置记录。
cdn_profile_json() {
  python3 - "$(cdn_provider_name)" "$OPS_ENV_NAME" "$OPS_ENV_CDN_DOMAIN" "$OPS_ENV_CDN_ORIGIN" \
    "$OPS_ENV_BASE_URL" "$ASSET_SCOPE" "$MEDIA_SCOPE" "$CACHE_RULES" "$OPS_ENV_CERT_MODE" "$OPS_ENV_CDN_CERT_NAME" <<'PY'
import json, sys
(provider, environment, domain, origin, main_origin, asset_scope, media_scope,
 cache_rules, cert_mode, cert_name) = sys.argv[1:11]
print(json.dumps({
    'provider': provider,
    'environment': environment,
    'cdnDomain': domain or None,
    'originHost': origin or None,
    'mainOrigin': main_origin,
    'assetScope': asset_scope,
    'mediaScope': media_scope,
    'cacheRules': json.loads(cache_rules),
    'certMode': cert_mode,
    'certName': cert_name or None,
}, ensure_ascii=False, sort_keys=True))
PY
}

# 写入 ops/cdn.json 的只读状态/配置摘要；不包含凭据。
cdn_record_state() {
  local status="$1" detail="$2" digest="$3" changed="$4"
  mkdir -p "$OPS_DIR"
  python3 - "$OPS_DIR/cdn.json" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$status" "$detail" "$digest" "$changed" <<'PY'
import json, os, sys
path, now, status, detail, digest, changed = sys.argv[1:7]
profile = json.loads(os.environ['CDN_PROFILE_JSON'])
payload = {
    'schemaVersion': 2,
    'provider': profile.get('provider'),
    'environment': profile.get('environment'),
    'domain': profile.get('cdnDomain'),
    'origin': profile.get('originHost'),
    'assetScope': profile.get('assetScope'),
    'mediaScope': profile.get('mediaScope'),
    'profileDigest': digest,
    'profileChanged': bool(int(changed)),
    'lastAction': {'status': status, 'detail': detail, 'at': now},
}
tmp = path + '.tmp'
with open(tmp, 'w', encoding='utf-8') as fh:
    json.dump(payload, fh, ensure_ascii=False, indent=2, sort_keys=True)
    fh.write('\n')
os.chmod(tmp, 0o644)
os.replace(tmp, path)
PY
}

# 计算配置档案摘要并写入全局变量（供同进程内记录状态使用，不能放进命令替换子 shell）。
cdn_profile_prepare() {
  CDN_PROFILE_JSON=$(cdn_profile_json)
  CDN_PROFILE_DIGEST=$(printf '%s' "$CDN_PROFILE_JSON" | sha256sum | cut -d' ' -f1)
  export CDN_PROFILE_JSON CDN_PROFILE_DIGEST
}

cdn_profile_changed() {
  local digest="$1"
  python3 - "$OPS_DIR/cdn.json" "$digest" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    print(0 if data.get('profileDigest') == sys.argv[2] else 1)
except Exception:
    print(1)
PY
}

# ---------------------------------------------------------------------------
# local-simulation provider：dev 未启用 CDN，只做配置契约与站点资源校验。
# ---------------------------------------------------------------------------
local_status() {
  local digest
  cdn_profile_prepare
  digest=$CDN_PROFILE_DIGEST
  log "CDN provider=local-simulation（$OPS_ENV_NAME 未启用 CDN/无生产凭据；不访问生产）"
  printf '%s\n' "$CDN_PROFILE_JSON" | python3 -m json.tool
  log "说明：生产 CDN 域名/回源/证书由 Step 3 在公网环境经 ops cdn 配置并验证；本输出不是生产状态。"
  echo "OPS_CDN_PROVIDER=local-simulation"
  echo "OPS_CDN_ENABLED=$OPS_ENV_CDN_ENABLED"
  echo "OPS_CDN_PROFILE_DIGEST=$digest"
}

local_verify() {
  local asset_ref asset digest changed weights summary
  asset_ref=$(cdn_first_asset) || die "无法从 site/current/index.html 解析 /assets/ 资源引用"
  asset=$(cdn_asset_path "$asset_ref") || die "站点资源引用无法解析为 /assets/ 路径：$asset_ref"
  cdn_validate_asset_hash "$asset" || die "站点资源未带内容 hash，不满足 CDN 不可变缓存前提：$asset"
  [ -d "$SITE/current/assets" ] || die "站点 assets 目录不存在：$SITE/current/assets"
  weights=$(cdn_cache_rules_weights)
  summary=$(cdn_cache_rules_summary)
  # 公开媒体/模型资产也是 CDN 的长缓存范围；本地模拟必须证明规则表包含该前缀，
  # 否则 set-cache 会在生产漏配而 verify 的回读对账也无法暴露。
  case ",$weights," in
    *",$MEDIA_SCOPE="*) : ;;
    *) die "缓存规则缺少公开媒体/模型资产路径 $MEDIA_SCOPE（cdn-cache-rules.py）" ;;
  esac
  log "缓存规则权重（阿里云语义：数值越大优先级越高；兜底 / 最低）：$summary"
  log "公开媒体/模型资产缓存范围：$MEDIA_SCOPE（1 年 immutable；权重见上）"
  cdn_profile_prepare
  digest=$CDN_PROFILE_DIGEST
  changed=$(cdn_profile_changed "$digest")
  mkdir -p "$OPS_DIR"
  cdn_record_state ok "local simulation: asset=$asset media=$MEDIA_SCOPE weights=$weights" "$digest" "$changed"
  python3 - "$OPS_DIR/cert.json" <<'PY' || true
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding='utf-8'))
    print(f"证书：mode={data.get('domain')} status={data.get('status')} message={data.get('message')}")
except Exception:
    print('证书：ops/cert.json 尚未生成（运行 ops status 或 ops cdn cert-status）')
PY
  if [ "$changed" -eq 0 ]; then
    log "RESULT PASS  CDN 本地配置校验通过；配置摘要未变化（$digest，幂等）"
  else
    log "RESULT PASS  CDN 本地配置校验通过；配置摘要已更新（$digest）"
  fi
  log "证据口径：local-simulation，仅验证站点资源与配置契约；未连接生产 CDN、未验证回源/缓存/证书。"
  echo "OPS_CDN_VERIFIED=local-simulation"
  echo "OPS_CDN_PROFILE_DIGEST=$digest"
  echo "OPS_CDN_PROFILE_CHANGED=$changed"
  echo "OPS_CDN_CACHE_WEIGHTS=$weights"
  echo "OPS_CDN_CACHE_READBACK=local-simulation"
}

local_cert_status() {
  bash "$SCRIPT_DIR/ops-cert-status.sh" >/dev/null 2>&1 || true
  log "证书 provider=local-simulation"
  if [ -f "$OPS_DIR/cert.json" ]; then
    python3 - "$OPS_DIR/cert.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding='utf-8'))
print(json.dumps({
    'domain': data.get('domain'),
    'status': data.get('status'),
    'notAfter': data.get('notAfter'),
    'daysLeft': data.get('daysLeft'),
    'lastCheckedAt': data.get('lastCheckedAt'),
    'message': data.get('message'),
}, ensure_ascii=False, indent=2, sort_keys=True))
PY
  else
    log "WARN  缺少 ops/cert.json，无法读取证书摘要"
  fi
  log "说明：dev 未启用 CDN，入口由宿主 Caddy 的内部 CA 承载；本动作只读，不执行强制续期、不上传证书。"
  echo "OPS_CDN_CERT_PROVIDER=local-simulation"
}

# ---------------------------------------------------------------------------
# aliyun provider：生产 CDN。
# ---------------------------------------------------------------------------
DOMAIN="$OPS_ENV_CDN_DOMAIN"
ORIGIN_HOST="$OPS_ENV_CDN_ORIGIN"
MAIN_ORIGIN="$OPS_ENV_BASE_URL"
# ACME webroot 由服务器 ops 的宿主 Caddy 读取并响应 /.well-known/acme-challenge/。
ACME_WEBROOT="$SITE/acme-webroot"
CDN_RAM_CONFIG="$OPS_ENV_OSS_CONFIG"
PROFILE="$OPS_ENV_CDN_PROFILE"
ALIYUN_CONFIG="/root/.aliyun/config.json"
CERT_NAME="$OPS_ENV_CDN_CERT_NAME"
CERT_DIR="$OPS_ENV_CERT_DIR"

aliyun_cli() { aliyun --config-path "$ALIYUN_CONFIG" --profile "$PROFILE" "$@"; }

ensure_aliyun() {
  if ! command -v aliyun >/dev/null 2>&1; then
    log "安装 Aliyun CLI 到 /usr/local/bin/aliyun …"
    local tmp; tmp=$(mktemp -d "${TMPDIR:-/var/tmp}/guiwei-aliyun-cli.XXXXXX")
    trap 'rm -rf "$tmp"' RETURN
    curl -fsSL -o "$tmp/aliyun-cli.tgz" https://aliyuncli.alicdn.com/aliyun-cli-linux-latest-amd64.tgz
    tar -xzf "$tmp/aliyun-cli.tgz" -C "$tmp"
    install -m 0755 "$(find "$tmp" -type f -name aliyun -perm -u+x | head -1)" /usr/local/bin/aliyun
    rm -rf "$tmp"
    trap - RETURN
    aliyun version >/dev/null
  fi
  mkdir -p "$(dirname "$ALIYUN_CONFIG")"
  chmod 700 "$(dirname "$ALIYUN_CONFIG")" 2>/dev/null || true
}

ensure_profile() {
  ensure_aliyun
  local ak_id ak_secret
  [ -f "$CDN_RAM_CONFIG" ] || die_prereq "缺少 CDN 凭据文件（$CDN_RAM_CONFIG，root-only）；生产 CDN 动作不可用"
  ak_id=$(awk -F= '/^accessKeyID=/{print $2}' "$CDN_RAM_CONFIG" | tr -d '[:space:]')
  ak_secret=$(awk -F= '/^accessKeySecret=/{print $2}' "$CDN_RAM_CONFIG" | tr -d '[:space:]')
  [ -n "$ak_id" ] && [ -n "$ak_secret" ] || die_prereq "无法从 $CDN_RAM_CONFIG 读取 CDN 凭据"
  # configure 会写 ~/.aliyun/config.json（root 600）；凭据不出现在日志。
  aliyun configure set --profile "$PROFILE" --mode AK --access-key-id "$ak_id" \
    --access-key-secret "$ak_secret" --region cn-shanghai >/dev/null
  chmod 600 "$ALIYUN_CONFIG" 2>/dev/null || true
  log "CDN API 凭据就绪（profile=$PROFILE, config=$ALIYUN_CONFIG）"
}

# 读取 CDN 域名功能配置到文件；只调用只读 API，不修改配置。
cdn_describe_configs() {
  local out="$1"
  aliyun_cli cdn DescribeCdnDomainConfigs --DomainName "$DOMAIN" >"$out" 2>"$out.err"
}

# 对账回读配置与权威规则表；退出码：0 一致、10 规则漂移、11 未受管/重复规则、其它为错误。
cdn_cache_rules_diff() {
  python3 "$CDN_RULES_PY" diff --actual "$1"
}

# 写入后轮询回读，等待配置一致；返回 0 一致，1 超时或不可解析。
cdn_cache_rules_await() {
  local tmp="$1" attempt=0 rc
  while [ "$attempt" -lt 6 ]; do
    if cdn_describe_configs "$tmp/readback.json"; then
      rc=0
      cdn_cache_rules_diff "$tmp/readback.json" >"$tmp/readback.diff" 2>"$tmp/readback.err" || rc=$?
      if [ "$rc" -eq 0 ]; then
        return 0
      fi
      if [ "$rc" -ne 10 ]; then
        log "FAIL  回读缓存规则解析/执行失败（exit $rc）：$(tail -3 "$tmp/readback.err" | tr '\n' ' ')"
        cat "$tmp/readback.diff" >&2 || true
        return 1
      fi
    else
      log "WARN  回读 CDN 缓存规则失败：$(tail -2 "$tmp/readback.json.err" | tr '\n' ' ')"
    fi
    attempt=$((attempt + 1))
    [ "$attempt" -ge 6 ] || sleep 2
  done
  log "FAIL  写入后回读仍与契约不一致（已回读 $attempt 次）"
  cat "$tmp/readback.diff" >&2 || true
  return 1
}

cmd_status() {
  ensure_profile
  log "CDN 域名：$DOMAIN（源站 $ORIGIN_HOST）"
  aliyun_cli cdn DescribeCdnDomainDetail --DomainName "$DOMAIN"
}

cmd_set_origin() {
  ensure_profile
  local sources funcs asset_ref asset_path code digest changed
  cdn_profile_prepare
  digest=$CDN_PROFILE_DIGEST
  changed=$(cdn_profile_changed "$digest")
  sources="[{\"content\":\"$ORIGIN_HOST\",\"type\":\"domain\",\"port\":443,\"priority\":\"20\",\"weight\":\"10\"}]"
  log "回源改为 HTTPS:443（$sources）"
  aliyun_cli cdn BatchUpdateCdnDomain --DomainName "$DOMAIN" --Sources "$sources"
  # HTTPS 回源三件套必须成组：源站 port=443 + 回源 Host + 回源 SNI。
  # 只改 port 而不带 SNI 时，CDN 边缘到源站 443 的 ClientHello 无 SNI，服务器 ops 的宿主
  # Caddy 直接回 TLS alert（现象为 HTTP 请求经 CDN 返回 502）。Host 与 SNI 都用主站域名。
  funcs="[
    {\"functionName\":\"set_req_host_header\",\"functionArgs\":[{\"argName\":\"domain_name\",\"argValue\":\"$ORIGIN_HOST\"}]},
    {\"functionName\":\"https_origin_sni\",\"functionArgs\":[{\"argName\":\"enabled\",\"argValue\":\"on\"},{\"argName\":\"https_origin_sni\",\"argValue\":\"$ORIGIN_HOST\"}]}
  ]"
  log "配置回源 Host + 回源 SNI：$ORIGIN_HOST"
  aliyun_cli cdn BatchSetCdnDomainConfig --DomainNames "$DOMAIN" --Functions "$funcs"
  # 自检：用当前入口引用的第一个资源经 CDN(HTTP) 拉取，确认回源三件套真的生效。
  # 引用可能是完整 CDN URL，必须先经统一 helper 提取 path；自检刻意使用 HTTP，
  # 因为 set-origin 可能早于 CDN 证书部署，自检只验证回源链路而不依赖 TLS。
  asset_ref=$(cdn_first_asset || true)
  if [ -n "$asset_ref" ]; then
    asset_path=$(cdn_asset_path "$asset_ref") || {
      cdn_record_state failed "set-origin self-check asset invalid" "$digest" "$changed"
      die "回源自检无法解析站点资源引用：$asset_ref"
    }
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "http://$DOMAIN$asset_path" || echo 000)
    if [ "$code" = "200" ]; then
      log "PASS  回源三件套生效（HTTP CDN $asset_path -> 200）"
    else
      cdn_record_state failed "set-origin self-check HTTP $code" "$digest" "$changed"
      log "FAIL  回源配置疑似未生效（HTTP CDN $asset_path -> $code）；检查源站 443/Host/SNI 与服务器 ops 的宿主 Caddy 日志"
      return 1
    fi
  fi
  cdn_record_state ok "set-origin" "$digest" "$changed"
}

cmd_set_cache() {
  ensure_profile
  local funcs digest changed summary weights tmp rc
  cdn_profile_prepare
  digest=$CDN_PROFILE_DIGEST
  changed=$(cdn_profile_changed "$digest")
  funcs=$(cdn_cache_rules_functions)
  summary=$(cdn_cache_rules_summary)
  weights=$(cdn_cache_rules_weights)
  cdn_tmp_prepare
  tmp=$CDN_TMP_DIR
  log "缓存规则权重（阿里云语义：数值越大优先级越高；兜底 / 最低）：$summary"
  # 先只读回读：一致则不写；存在未受管规则则拒绝，避免写入后无法收敛。
  if cdn_describe_configs "$tmp/before.json"; then
    rc=0
    cdn_cache_rules_diff "$tmp/before.json" >"$tmp/before.diff" 2>"$tmp/before.err" || rc=$?
    case "$rc" in
      0)
        log "PASS  缓存规则已与契约一致；跳过写入（0 变更）"
        cdn_record_state ok "set-cache no-op weights=$weights" "$digest" "$changed"
        echo "OPS_CDN_CACHE_CHANGED=0"
        echo "OPS_CDN_CACHE_READBACK=ok"
        echo "OPS_CDN_CACHE_WEIGHTS=$weights"
        return 0
        ;;
      11)
        cat "$tmp/before.diff" >&2 || true
        die "CDN 存在未受管或重复的 path_based_ttl_set 规则；拒绝写入，先人工核对 $DOMAIN"
        ;;
      10)
        log "检测到缓存规则漂移，按契约重写："
        python3 -m json.tool "$tmp/before.diff" >&2 || cat "$tmp/before.diff" >&2 || true
        ;;
      *)
        cat "$tmp/before.diff" >&2 || true
        cat "$tmp/before.err" >&2 || true
        die "读取/解析 CDN 现有缓存规则失败（exit $rc）"
        ;;
    esac
  else
    log "WARN  无法回读现有缓存规则（可能尚未配置）；按契约写入后回读校验"
  fi
  log "写入缓存规则：/assets/* 与 /api/v1/cdn/*（公开媒体/模型资产）1 年 immutable；index/sw/挑战路径 0；/static/* 1 天；其余 0"
  aliyun_cli cdn BatchSetCdnDomainConfig --DomainNames "$DOMAIN" --Functions "$funcs"
  if ! cdn_cache_rules_await "$tmp"; then
    cdn_record_state failed "set-cache readback mismatch weights=$weights" "$digest" "$changed"
    die "缓存规则写入后回读不一致；CDN 配置未按权重契约生效"
  fi
  cdn_record_state ok "set-cache weights=$weights configChanged=1" "$digest" "$changed"
  log "PASS  缓存规则已写入并回读一致：$summary"
  echo "OPS_CDN_CACHE_CHANGED=1"
  echo "OPS_CDN_CACHE_READBACK=ok"
  echo "OPS_CDN_CACHE_WEIGHTS=$weights"
}

# HTTP-01 证书（webroot 在 site/acme-webroot；由服务器 ops 的宿主 Caddy 提供挑战路由，
# 经 CDN 回源到主站）。证书只用于 CDN 域名，不是源站入口证书。
cmd_cert_issue() {
  ensure_profile
  command -v certbot >/dev/null 2>&1 || { log "安装 certbot …"; apt-get update -qq && apt-get install -y -qq certbot; }
  mkdir -p "$ACME_WEBROOT/.well-known/acme-challenge"
  chmod 755 "$ACME_WEBROOT" "$ACME_WEBROOT/.well-known" "$ACME_WEBROOT/.well-known/acme-challenge"
  local email="$OPS_ENV_ACME_EMAIL"
  log "申请 Let's Encrypt 证书：$DOMAIN（webroot=$ACME_WEBROOT）"
  certbot certonly --webroot -w "$ACME_WEBROOT" -d "$DOMAIN" --cert-name "$CERT_NAME" \
    --non-interactive --agree-tos -m "$email" --keep-until-expiring
  log "证书就绪：$CERT_DIR（fullchain.pem/privkey.pem）"
}

cmd_cert_deploy() {
  ensure_profile
  local fullchain="$CERT_DIR/fullchain.pem"
  local privkey="$CERT_DIR/privkey.pem"
  require_file "$fullchain"
  require_file "$privkey"
  log "上传证书并启用 HTTPS（cert_name=$CERT_NAME）"
  aliyun_cli cdn SetCdnDomainSSLCertificate --DomainName "$DOMAIN" --SSLProtocol on --CertType upload \
    --CertName "$CERT_NAME" --SSLPub "$(cat "$fullchain")" --SSLPri "$(cat "$privkey")"
  log "PASS  HTTPS 已启用（证书上传完成）"
}

cmd_cert_renew() {
  cdn_require_enabled
  command -v certbot >/dev/null 2>&1 || die "certbot 未安装"
  certbot renew --quiet --cert-name "$CERT_NAME"
  cmd_cert_deploy
}

cmd_cert_status() {
  mkdir -p "$OPS_DIR"
  bash "$SCRIPT_DIR/ops-cert-status.sh" >/dev/null 2>&1 || true
  if [ -f "$OPS_DIR/cert.json" ]; then
    log "证书状态（只读，不续期）："
    python3 -m json.tool "$OPS_DIR/cert.json"
  else
    log "WARN  缺少 ops/cert.json，无法读取证书状态"
  fi
  echo "OPS_CDN_CERT_STATUS=ok"
}

cmd_refresh() {
  ensure_profile
  # 刷新 URL 的域名/路径白名单由公开入口 `ops.sh` 统一校验（/assets/ 与 /api/v1/cdn/）；
  # 本动作只提交完整 URL，不在这里复制第二套域名匹配逻辑。
  [ "$#" -gt 0 ] || die "用法：cdn.sh refresh <url...>（仅 /assets/ 与 /api/v1/cdn/ 下的 CDN URL）"
  local urls; urls=$(printf '%s\n' "$@" | tr '\n' ',')
  aliyun_cli cdn RefreshObjectCaches --ObjectType File --ObjectPath "${urls%,}"
  log "PASS  已提交刷新：${urls%,}"
}

cmd_verify() {
  ensure_profile
  local asset_ref asset_path asset_url origin_sha origin_status headers weights summary tmp rc attempt expect_encoding
  asset_ref=$(cdn_first_asset) || die "无法从 current/index.html 解析 /assets/ 资源引用"
  # 入口切到 CDN 基址后引用可能是完整 URL；统一 helper 提取 path 并校验主机，
  # 禁止把原始引用再次拼接 CDN 域名。
  asset_path=$(cdn_asset_path "$asset_ref") || die "站点资源引用无法解析为 /assets/ 路径：$asset_ref"
  asset_url=$(cdn_asset_url "https://$DOMAIN/" "$asset_ref") || die "无法生成 CDN 资源 URL：$asset_ref"
  log "验证：$asset_url（浏览器 Accept-Encoding，GET；连续 3 次观察 X-Cache/Age）"
  cdn_tmp_prepare
  tmp=$CDN_TMP_DIR

  # 内容基准取源站 identity body；源站失败直接退出，不跳过摘要比对。
  origin_status=$(curl -sS --max-time 30 -H 'Accept-Encoding: identity' \
    -D "$tmp/origin.headers" -o "$tmp/origin.body" -w '%{http_code}' \
    "$MAIN_ORIGIN$asset_path" 2>/dev/null || echo 000)
  [ "$origin_status" = "200" ] \
    || die "源站资源请求失败：$MAIN_ORIGIN$asset_path（status=$origin_status；headers=$tmp/origin.headers）"
  origin_sha=$(sha256sum "$tmp/origin.body" | cut -d' ' -f1)

  # 源站存在预压缩变体时，浏览器请求必须拿到同一编码；否则“缓存命中”可能只是 identity 变体。
  expect_encoding=""
  if [ -f "$SITE/current$asset_path.br" ]; then
    expect_encoding="br"
  elif [ -f "$SITE/current$asset_path.gz" ]; then
    expect_encoding="gzip"
  fi

  # 浏览器风格 GET：curl --compressed 负责按 Content-Encoding 解压 br/gzip/zstd，
  # 使摘要与源站 identity body 可比。首次允许 MISS，后续必须 HIT 且 Age 增长。
  for attempt in 1 2 3; do
    if ! curl -sS --compressed --max-time 30 \
      -H 'Accept-Encoding: gzip, deflate, br, zstd' \
      -D "$tmp/asset-$attempt.headers" -o "$tmp/asset-$attempt.body" \
      "$asset_url"; then
      die "CDN 资源请求失败：$asset_url（第 $attempt 次；headers=$tmp/asset-$attempt.headers）"
    fi
    sha256sum "$tmp/asset-$attempt.body" | cut -d' ' -f1 > "$tmp/asset-$attempt.sha256"
    [ "$attempt" -eq 3 ] || sleep 2
  done

  # 入口 HTML 允许 CDN MISS，但必须保持 no-cache；不能把首页当作可长期缓存资源。
  curl -sS --compressed --max-time 30 -H 'Accept-Encoding: gzip, deflate, br, zstd' \
    -D "$tmp/html.headers" -o "$tmp/html.body" "https://$DOMAIN/" \
    || die "CDN 入口 HTML 请求失败：https://$DOMAIN/（headers=$tmp/html.headers）"

  local verify_encoding_args=()
  [ -z "$expect_encoding" ] || verify_encoding_args+=(--require-encoding "$expect_encoding")
  python3 "$CDN_VERIFY_PY" asset --dir "$tmp" --attempts 3 \
    --origin-sha256 "$origin_sha" --url "$asset_url" "${verify_encoding_args[@]}" \
    || die "CDN 资源缓存验收失败：$asset_url（诊断见上方尝试明细）"
  python3 "$CDN_VERIFY_PY" html --headers "$tmp/html.headers" --url "https://$DOMAIN/" \
    || die "CDN 入口 HTML 缓存验收失败：https://$DOMAIN/"

  # 命中尝试的响应头用于 CORS/缓存头提示；硬失败只有上面的状态/缓存/摘要断言。
  headers="$tmp/asset-2.headers"
  tr -d '\r' < "$headers" | grep -qi "access-control-allow-origin: *$MAIN_ORIGIN" \
    || log "WARN  CDN 响应缺少 Access-Control-Allow-Origin（字体/模块脚本跨域会失败），需检查 CDN 是否透传源站头"
  tr -d '\r' < "$headers" | grep -qi 'cache-control: *public, max-age=31536000, immutable' \
    || log "WARN  CDN 缓存头与预期不同（assets 应为 1 年 immutable）"
  # 缓存规则回读：权重倒置时资源仍可 200，但 TTL 不生效；verify 必须把规则优先级纳入门禁。
  weights=$(cdn_cache_rules_weights)
  summary=$(cdn_cache_rules_summary)
  cdn_profile_prepare
  log "缓存规则权重（阿里云语义：数值越大优先级越高；兜底 / 最低）：$summary"
  cdn_describe_configs "$tmp/configs.json" || die "无法回读 CDN 缓存规则（DescribeCdnDomainConfigs）"
  rc=0
  cdn_cache_rules_diff "$tmp/configs.json" >"$tmp/rules.diff" 2>"$tmp/rules.err" || rc=$?
  if [ "$rc" -ne 0 ]; then
    python3 -m json.tool "$tmp/rules.diff" >&2 || cat "$tmp/rules.diff" >&2 || true
    cdn_record_state failed "verify rules mismatch weights=$weights" "$CDN_PROFILE_DIGEST" "$(cdn_profile_changed "$CDN_PROFILE_DIGEST")"
    die "CDN 缓存规则与契约不一致（权重序/路径优先级）；缓存 TTL 可能未生效"
  fi
  cdn_record_state ok "verify asset=$asset_path weights=$weights" "$CDN_PROFILE_DIGEST" "$(cdn_profile_changed "$CDN_PROFILE_DIGEST")"
  log "RESULT PASS  CDN asset=200（无 Range/206）、br/gzip 变体连续 HIT 且 Age 增长、解压摘要与源站一致；缓存规则权重与路径优先级回读一致"
  echo "OPS_CDN_CACHE_READBACK=ok"
  echo "OPS_CDN_CACHE_WEIGHTS=$weights"
}

# 动作分派：dev 的变更动作在 provider 层返回前置条件（exit 4），只读动作走本地模拟。
case "$ACTION" in
  status)
    if [ "$(cdn_provider_name)" = "local-simulation" ]; then local_status; else cmd_status; fi
    ;;
  verify)
    if [ "$(cdn_provider_name)" = "local-simulation" ]; then local_verify; else cmd_verify; fi
    ;;
  cert-status)
    if [ "$(cdn_provider_name)" = "local-simulation" ]; then local_cert_status; else cmd_cert_status; fi
    ;;
  set-origin)
    cdn_require_enabled; cmd_set_origin ;;
  set-cache)
    cdn_require_enabled; cmd_set_cache ;;
  cert-issue)
    cdn_require_enabled; cmd_cert_issue ;;
  cert-deploy)
    cdn_require_enabled; cmd_cert_deploy ;;
  cert-renew)
    cdn_require_enabled; cmd_cert_renew ;;
  refresh)
    cdn_require_enabled; cmd_refresh "$@" ;;
  *)
    sed -n '2,30p' "${BASH_SOURCE[0]}"; exit 2 ;;
esac
