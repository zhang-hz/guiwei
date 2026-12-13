/**
 * 日志、审计与错误文本的统一脱敏。
 *
 * 职责：把自由文本中的凭据形态（连接串密码、Bearer/Cookie、私钥、常见 API key、
 * JWT 与密钥类键值）替换为固定占位符；把结构化对象按敏感键递归替换，供审计摘要与
 * 证据字段使用。输出永远不包含原始秘密值。
 *
 * 边界：这不是加密/权限控制，也不保证覆盖所有自定义秘密格式；字段白名单与“不记录用户
 * 内容”的设计约束仍是第一道防线。不读取环境变量、不访问网络、不写文件。
 *
 * 依赖方向：Node 内置正则/类型；被 logger 与仓储层引用，不依赖业务模块。
 *
 * 关键不变量：
 * - 替换是可重复执行的（幂等），且不会因输入长度产生指数级回溯；
 * - 键名匹配大小写不敏感；对象递归有深度与节点上限，避免异常对象拖垮日志路径；
 * - 普通文本中的数字、ID、错误码不受影响。
 */

/** 脱敏占位符。 */
export const REDACTED = '[REDACTED]';

/** 敏感键名（大小写不敏感）；用于结构化对象与 `key=value` 文本。 */
const SENSITIVE_KEY_PATTERN =
  '(?:password|passwd|pwd|secret|token|session[_-]?secret|device[_-]?code|poll[_-]?token|' +
  'qr[_-]?secret|qr[_-]?payload|api[_-]?key|apikey|access[_-]?key|' +
  'access[_-]?key[_-]?(?:id|secret)|oss[_-]?access[_-]?key(?:[_-]?(?:id|secret))?|' +
  'recovery[_-]?code|authorization|cookie|private[_-]?key|passphrase|client[_-]?secret)';

/** 敏感键名正则（不含 g，避免 lastIndex 状态）。 */
const SENSITIVE_KEY = new RegExp(`^${SENSITIVE_KEY_PATTERN}$`, 'iu');

/** 文本中的密钥类键值对。 */
const KEY_VALUE_PATTERN = new RegExp(`\\b(${SENSITIVE_KEY_PATTERN})\\s*[:=]\\s*("[^"]*"|'[^']*'|[^\\s,;]+)`, 'giu');

/** URL 中的 userinfo（保留协议，去掉用户名/密码）。 */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+)(?::[^@\s/]*)?@/giu;

/** Bearer 令牌。 */
const BEARER_TOKEN = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gu;

/** Cookie 头（整行替换）。 */
const COOKIE_HEADER = /\b(cookie|set-cookie)\s*[:=]\s*[^\n\r]+/giu;

/** PEM 私钥块。 */
const PRIVATE_KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gu;

/** JWT（三段 base64url）。 */
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/gu;

/** 常见服务商密钥前缀（OpenAI/DeepSeek、阿里云 AccessKey）。 */
const PROVIDER_KEY = /\b(?:sk-[A-Za-z0-9_-]{16,}|LTAI[A-Za-z0-9]{12,})\b/gu;

/** 对象递归上限。 */
const MAX_REDACT_DEPTH = 12;
const MAX_REDACT_NODES = 5_000;

/**
 * 对自由文本脱敏。
 *
 * @param text 日志消息、错误摘要或证据文本。
 * @returns 脱敏后的文本；输入为空时原样返回。
 */
export function redactSensitiveText(text: string): string {
  let output = text;
  output = output.replace(PRIVATE_KEY_BLOCK, '[REDACTED PRIVATE KEY]');
  output = output.replace(URL_CREDENTIALS, `$1${REDACTED}@`);
  output = output.replace(BEARER_TOKEN, `$1 ${REDACTED}`);
  output = output.replace(COOKIE_HEADER, `$1: ${REDACTED}`);
  output = output.replace(KEY_VALUE_PATTERN, `$1=${REDACTED}`);
  output = output.replace(JWT_TOKEN, REDACTED);
  output = output.replace(PROVIDER_KEY, REDACTED);
  return output;
}

/**
 * 判断键名是否属于敏感字段。
 *
 * @param key 对象键名。
 * @returns 命中敏感键名时返回 true。
 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/**
 * 对结构化对象递归脱敏。
 *
 * @param value 任意可 JSON 化值（审计摘要、证据元数据等）。
 * @returns 脱敏后的深拷贝；超过深度/节点上限的子树替换为占位符。
 */
export function redactSensitiveRecord(value: unknown): unknown {
  let nodes = 0;
  const walk = (current: unknown, depth: number): unknown => {
    nodes += 1;
    if (nodes > MAX_REDACT_NODES || depth > MAX_REDACT_DEPTH) return REDACTED;
    if (typeof current === "string") return redactSensitiveText(current);
    if (Array.isArray(current)) return current.map((entry) => walk(entry, depth + 1));
    if (current !== null && typeof current === "object") {
      const output: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(current as Record<string, unknown>)) {
        output[key] = isSensitiveKey(key) ? REDACTED : walk(entry, depth + 1);
      }
      return output;
    }
    return current;
  };
  return walk(value, 0);
}
