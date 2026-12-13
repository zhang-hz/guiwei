/**
 * 手机扫码登录「用户码」兜底路径的纯函数。
 *
 * 职责：把用户在手机上输入的 8 位用户码规范化为服务端可接收的形式
 * （`ABCD-EFGH`），并判断输入是否完整；同时提供相机不可用时的可操作文案。
 *
 * 边界：不发起请求、不读写存储、不处理票据状态——领取失败由数据层错误码表达，
 * 页面只负责映射成人话。用户码不是 bearer token，本模块不做任何本地持久化。
 *
 * 依赖方向：无业务依赖；`features/auth/pair` 消费。
 *
 * 关键不变量：输入只保留 A–Z 与 2–9（服务端票据字母表），大小写不敏感，
 * 第 5 个字符自动补连字符；拿不到完整 8 位时不允许提交。
 */

/** 用户码规范化后的固定长度（含连字符）。 */
export const USER_CODE_LENGTH = 9;

/**
 * 把原始输入规范化为 `XXXX-XXXX` 形态。
 *
 * 规则：统一大写、丢弃字母表外字符（含空格/连字符/中文）、最多 8 个有效字符，
 * 第 5 个字符前自动补 `-`，因此用户粘贴 `abcd efgh` 或 `ABCDEFGH` 都能得到提交值。
 *
 * @param raw 输入框当前文本（任意长度）。
 * @returns 规范化后的文本；不足 8 位时返回不含尾部连字符的前缀。
 */
export function normalizeUserCodeInput(raw: string): string {
  const alnum = raw
    .toUpperCase()
    .replace(/[^A-Z2-9]/gu, "")
    .slice(0, 8);
  return alnum.length > 4 ? `${alnum.slice(0, 4)}-${alnum.slice(4)}` : alnum;
}

/**
 * 判断输入是否已经是完整的 8 位用户码（允许带连字符或纯 8 位）。
 *
 * @param value 输入文本。
 * @returns 规范化为 `XXXX-XXXX` 后是否完整。
 */
export function isCompleteUserCode(value: string): boolean {
  const normalized = normalizeUserCodeInput(value);
  return normalized.length === USER_CODE_LENGTH && /^[A-Z2-9]{4}-[A-Z2-9]{4}$/u.test(normalized);
}

/**
 * 把用户码输入错误映射为可操作文案。
 *
 * @param raw 当前输入。
 * @returns 需要展示的原因；输入完整或为空时返回 null。
 */
export function describeUserCodeInputError(raw: string): string | null {
  if (raw.trim() === "") return null;
  return isCompleteUserCode(raw) ? null : "用户码是 8 位字母数字，例如 ABCD-EFGH。";
}

/** 将规范化后的用户码按 4 位分组显示（与 PC 屏幕一致）。 */
export function displayUserCode(normalized: string): string {
  return normalized;
}
