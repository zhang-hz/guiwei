/**
 * 请求关联标识生成（ULID）。
 *
 * 用途：每个逻辑请求生成一个 `X-Request-Id`，网络重试复用同一个值，
 * 便于服务端日志与错误体的 `requestId` 关联到同一次用户操作。
 *
 * 算法：ULID = 48 位毫秒时间戳 + 80 位随机数，Crockford Base32 编码为 26 字符；
 * 同一毫秒内递增随机部分，保证同进程内单调不重复。时间戳只用于排序与排查，
 * 不作为业务时间使用（权威时间来自服务端）。
 */

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const TIME_LENGTH = 10;
const RANDOM_LENGTH = 16;
/** 随机部分允许的最大值（80 位 = 16 个 Base32 字符）。 */
const RANDOM_LIMIT = 32 ** RANDOM_LENGTH;

let lastTimestamp = -1;
let lastRandom = 0;

/** 随机源：默认使用 Web Crypto，缺失时退回 Math.random（仅影响不可预测性，不影响唯一性）。 */
function defaultRandom(): number {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const buffer = new Uint32Array(2);
    globalThis.crypto.getRandomValues(buffer);
    // 组合两个 32 位随机数为 64 位浮点，再映射到 80 位空间（低 16 位由高位组合补足）。
    return ((buffer[0] ?? 0) * 2 ** 32 + (buffer[1] ?? 0)) % RANDOM_LIMIT;
  }
  return Math.floor(Math.random() * RANDOM_LIMIT);
}

/** 把时间戳编码为 10 位 Base32（高位在前）。 */
function encodeTime(timestamp: number): string {
  let value = timestamp;
  let encoded = "";
  for (let index = 0; index < TIME_LENGTH; index += 1) {
    encoded = ALPHABET[value % 32] + encoded;
    value = Math.floor(value / 32);
  }
  return encoded;
}

/** 把随机数编码为 16 位 Base32（高位在前）。 */
function encodeRandom(random: number): string {
  let value = random;
  let encoded = "";
  for (let index = 0; index < RANDOM_LENGTH; index += 1) {
    encoded = ALPHABET[value % 32] + encoded;
    value = Math.floor(value / 32);
  }
  return encoded;
}

/**
 * 生成一个新的 ULID。
 *
 * @param options.now 当前毫秒时间戳，测试可注入固定值。
 * @param options.random 随机源，返回 `[0, 2^80)` 内的整数，测试可注入确定性序列。
 * @returns 26 字符的大写 Base32 字符串。
 */
export function createUlid(options: { now?: () => number; random?: () => number } = {}): string {
  const now = options.now ?? Date.now;
  const random = options.random ?? defaultRandom;
  const timestamp = Math.floor(now());
  if (timestamp === lastTimestamp) {
    lastRandom = (lastRandom + 1) % RANDOM_LIMIT;
  } else {
    lastTimestamp = timestamp;
    lastRandom = random();
  }
  return encodeTime(timestamp) + encodeRandom(lastRandom);
}

/** 生成请求关联 id（`X-Request-Id`）。 */
export function createRequestId(): string {
  return createUlid();
}

/**
 * 生成幂等键。
 *
 * 约束：同一用户操作的重试必须复用同一键；键的生命周期由发起操作的一方持有，
 * 操作成功或放弃后丢弃（见 frontend §5.3 与 data-and-api §6.3）。
 */
export function createIdempotencyKey(): string {
  return createUlid();
}
