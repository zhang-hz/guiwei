/**
 * 认证与家庭域的内部支撑：密码参数、设置归一化与展示脱敏纯函数。
 *
 * 职责：集中安全参数与纯函数，避免 auth-service/family-service 互相依赖；密码参数使用
 * OWASP 基线（Argon2id / 19 MiB / 2 次迭代 / 单并行），不做静默降级。
 *
 * 边界：不执行 IO、不含业务规则；`.env.example`/部署文档是密码参数的唯一部署说明来源。
 */

/** Argon2id 参数（`@node-rs/argon2` 默认算法即 Argon2id；显式固定成本参数，不做静默降级）。 */
export const PASSWORD_HASH_OPTIONS = {
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** 账号不存在时也执行一次校验，降低登录接口的用户枚举时序差异。 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHR2YWx1ZQ$Zm9vYmFyYmF6cXV4aGFzaHZhbHVl';

/** 家庭设置中影响会话能力开关的归一化视图（未配置时按文档默认值）。 */
export function normalizeSettings(raw: Record<string, unknown>): {
  timezone: string;
  ai: { enabled: boolean };
  catalog: { enabled: boolean };
  model: { allowFamilyGeneration: boolean };
} {
  const ai = raw['ai'];
  const catalog = raw['catalog'];
  const model = raw['model'];
  return {
    timezone: typeof raw['timezone'] === 'string' ? raw['timezone'] : 'Asia/Shanghai',
    ai: { enabled: isRecord(ai) ? ai['enabled'] !== false : true },
    catalog: { enabled: isRecord(catalog) ? catalog['enabled'] !== false : true },
    model: {
      allowFamilyGeneration: isRecord(model) ? model['allowFamilyGeneration'] !== false : true,
    },
  };
}

/** 判断值是否为普通对象。 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** PostgreSQL 唯一约束冲突识别（登录标识/成员重复）。 */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

/**
 * 读取唯一冲突的约束名（用于区分登录标识重复与凭证重复）。
 *
 * @param error 任意异常。
 * @returns Postgres `constraint` 字段；非唯一冲突或驱动未提供时为 null。
 */
export function uniqueViolationConstraint(error: unknown): string | null {
  if (!isUniqueViolation(error)) return null;
  const constraint = (error as { constraint?: unknown }).constraint;
  return typeof constraint === 'string' ? constraint : null;
}

/** API 角色映射：历史兼容值 child 在 API 契约中按只读 viewer 暴露（共享 ApiRole 不含 child）。 */
export function toApiRole(role: 'owner' | 'admin' | 'editor' | 'viewer' | 'child'): 'owner' | 'admin' | 'editor' | 'viewer' {
  return role === 'child' ? 'viewer' : role;
}

/** IP 脱敏展示（IPv4 保留两段；IPv6 截断）。 */
export function maskIp(ip: string | null): string | null {
  if (ip === null) {
    return null;
  }
  if (ip.includes(':')) {
    return `${ip.split(':').slice(0, 2).join(':')}:…`;
  }
  const parts = ip.split('.');
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.*.*` : ip;
}
