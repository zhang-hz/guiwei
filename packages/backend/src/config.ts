import type { LlmReasoningEffort } from '@guiwei/harness';
import {
  AI_MODEL_PRICE_DEFAULTS,
  parseAiEnv,
  type ResolvedAiEnv,
} from '@guiwei/shared';
import { z } from 'zod';

/**
 * 部署配置注册表与启动校验。
 *
 * 职责：按 `docs/architecture/implementation/backend.md` §9 的配置注册表解析环境变量，
 * 产出不可变的分组配置对象；缺失或非法配置在启动阶段立即失败（快速失败优于运行期半可用），
 * 并集中维护日志脱敏字段清单，供 logger/metrics/错误映射统一使用。
 *
 * 约束：
 * - 所有键都是部署级环境变量；家庭级设置存 `families.settings`，不属于本模块。
 * - AI 段由共享 `AiEnvSchema`/`parseAiEnv` 解析（`packages/shared/src/ai/env.ts`）：Provider 密钥独立
 *   （`AI_PRIMARY_API_KEY` / `AI_FALLBACK_API_KEY`，保留 `AI_API_KEY` 兼容别名）、回退基地址缺省回落
 *   主基地址、模型单价 micros 缺省 0；启用 AI 时 api/worker 至少提供一个主 Provider 密钥。
 * - 校验错误只返回「键路径 + 原因」，绝不回显环境变量的值，避免密钥进入日志或错误响应。
 * - 本模块不读取 `.env` 文件：仓库外 env 文件由部署/开发包装脚本注入进程环境（实现计划 §4.9）。
 *
 * 权威文档：`docs/architecture/implementation/backend.md` §9、§11.1；
 * 配置键与 API 契约的关系见 `docs/architecture/implementation/data-and-api.md` §5.2。
 */

/** 服务端进程角色。CLI 离线命令只依赖数据库与 operator 身份，不校验 Web/媒体相关必填项。 */
export type ConfigContext = 'api' | 'worker' | 'cli';

/** 布尔环境变量允许的输入形态；与部署脚本、Compose env_file 的书写习惯保持一致。 */
const BOOLEAN_ENV_VALUES = new Map([
  ['1', true],
  ['true', true],
  ['on', true],
  ['yes', true],
  ['0', false],
  ['false', false],
  ['off', false],
  ['no', false],
]);

/**
 * 解析布尔环境变量。
 *
 * @remarks 允许 `1/0`、`true/false`、`on/off`、`yes/no` 四种写法（大小写不敏感）。
 * 其他取值视为配置错误：静默取默认值会让部署配置的笔误难以发现。
 */
const booleanFromEnv = z
  .string()
  .transform((rawValue, context) => {
    const normalized = rawValue.trim().toLowerCase();
    const parsed = BOOLEAN_ENV_VALUES.get(normalized);
    if (parsed === undefined) {
      context.addIssue({
        code: 'custom',
        message: '必须是 1/0、true/false、on/off 或 yes/no',
      });
      return z.NEVER;
    }
    return parsed;
  });

/**
 * 解析整数环境变量。
 *
 * @param minimum 允许的最小值（含）。
 * @param maximum 允许的最大值（含）；省略表示不设上限。
 */
function integerFromEnv(minimum: number, maximum?: number) {
  return z.string().transform((rawValue, context) => {
    const normalized = rawValue.trim();
    if (!/^-?\d+$/.test(normalized)) {
      context.addIssue({ code: 'custom', message: '必须是十进制整数' });
      return z.NEVER;
    }
    const parsed = Number.parseInt(normalized, 10);
    if (parsed < minimum || (maximum !== undefined && parsed > maximum)) {
      context.addIssue({
        code: 'custom',
        message: maximum === undefined ? `必须 ≥ ${minimum}` : `必须在 ${minimum}–${maximum} 之间`,
      });
      return z.NEVER;
    }
    return parsed;
  });
}

/** 非空字符串（用于路径、Provider 模型名等）；只做存在性校验，不校验格式内容。 */
const nonEmptyString = z.string().min(1);

/** HTTP(S) 绝对地址；用于 WebAuthn Origin、Provider 网关、第三方目录地址。 */
const httpUrl = z
  .url()
  .refine((value) => value.startsWith('http://') || value.startsWith('https://'), {
    message: '必须是 http(s) 绝对地址',
  });

/**
 * 公开 CDN 基址（`CDN_BASE_URL`）：可选的 http(s) 绝对 origin。
 *
 * @remarks 只接受 origin（无 path/query/fragment/凭据）；尾部斜杠在解析时归一化去除，
 * 避免与固定 API 路径拼接出双斜杠。URL 拼接使用字符串拼接而不是 `new URL`，以保持前缀稳定。
 */
const cdnBaseUrl = z
  .string()
  .superRefine((value, ctx) => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: '必须是合法的绝对地址' });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      ctx.addIssue({ code: 'custom', message: '必须是 http(s) 绝对地址' });
    }
    if (parsed.username !== '' || parsed.password !== '') {
      ctx.addIssue({ code: 'custom', message: '不得包含凭据' });
    }
    if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
      ctx.addIssue({ code: 'custom', message: '不得包含 path/query/fragment' });
    }
  })
  .transform((value) => value.replace(/\/+$/u, ''));

/** 可选 CDN 基址：部署未配置或写成空字符串时视为未启用。 */
const optionalCdnBaseUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  cdnBaseUrl.optional(),
);

/**
 * ShowAPI 66-22 商品条码接口的缺省地址。
 *
 * @remarks `CATALOG_BASE_URL` 只部署配置覆盖；接口地址本身含接入点路径，密钥通过查询参数追加。
 */
export const DEFAULT_CATALOG_BASE_URL = 'https://route.showapi.com/66-22';

/** 本机回环主机名：仅这些主机允许 http（本机开发/联调）；其余环境必须 https。 */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * 部署 origin（`PUBLIC_ORIGIN`）：WebAuthn RP、Cookie 域、二维码载荷与写请求来源校验的唯一权威。
 *
 * @remarks 必须是「无 path/query/fragment/尾斜杠/凭据」的 http(s) 绝对 origin；生产 https，
 * 仅本机回环调试允许 http。错误值必须在启动时拒绝，不能等到发码/渲染时抛 RangeError。
 */
const publicOriginUrl = z.string().superRefine((value, ctx) => {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: '必须是合法的绝对 origin' });
    return;
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/gu, '');
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(hostname))) {
    ctx.addIssue({ code: 'custom', message: '生产必须是 https origin（仅本机回环调试允许 http）' });
  }
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    ctx.addIssue({ code: 'custom', message: '不得包含 path/query/fragment' });
  }
  if (value.endsWith('/')) {
    ctx.addIssue({ code: 'custom', message: '不得以 / 结尾' });
  }
  if (parsed.username !== '' || parsed.password !== '') {
    ctx.addIssue({ code: 'custom', message: '不得包含凭据' });
  }
});

/** PostgreSQL 连接串：必须是 `postgres://` 或 `postgresql://` 绝对 URL（backend.md §9 的 url 类型）。 */
const postgresUrl = z
  .string()
  .min(1)
  .refine(
    (value) => {
      try {
        const protocol = new URL(value).protocol;
        return protocol === 'postgres:' || protocol === 'postgresql:';
      } catch {
        return false;
      }
    },
    { message: '必须是 postgres:// 或 postgresql:// 连接串' },
  );

/**
 * 环境变量全量注册表（非 AI 段；目标：与 `backend.md` §9 配置注册表一一对应）。
 *
 * @remarks `AI_*` 段由共享 `parseAiEnv`（`packages/shared/src/ai/env.ts`）解析后合并，
 * 避免 shared/backend 两套键与默认值漂移；其余键在此按字符串解析并转换为业务类型。
 * 新增配置键必须同步更新 `backend.md` §9 与 `.env.example`。
 */
export const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
    PUBLIC_ORIGIN: publicOriginUrl.optional(),
    DATABASE_URL: postgresUrl,
    // 媒体根目录：容器内默认 /data/files；部署必须显式挂载可写卷，开发/测试可覆盖为临时目录。
    MEDIA_ROOT: nonEmptyString.default('/data/files'),
    // 公开 CDN 基址（可选）：非空时图片/模型资产 URL 指向 CDN 能力路径；空表示保持同源相对路径。
    CDN_BASE_URL: optionalCdnBaseUrl,
    PG_POOL_SIZE: integerFromEnv(1, 50).default(10),
    // 连接级超时（数据库加固）：语句 15s、锁等待 2s、事务空闲 30s、应用事务预算 20s；部署可按慢查询画像调整。
    DB_STATEMENT_TIMEOUT_MS: integerFromEnv(100).default(15_000),
    DB_LOCK_TIMEOUT_MS: integerFromEnv(100).default(2_000),
    DB_IDLE_IN_TRANSACTION_TIMEOUT_MS: integerFromEnv(100).default(30_000),
    DB_TRANSACTION_TIMEOUT_MS: integerFromEnv(100).default(20_000),
    SESSION_TTL_DAYS: integerFromEnv(1, 90).default(30),
    SESSION_ABSOLUTE_DAYS: integerFromEnv(30, 365).default(90),
    // Cookie 安全属性：默认强制 Secure + `__Host-` 前缀；仅本机 HTTP 开发可关闭。
    SESSION_COOKIE_SECURE: booleanFromEnv.default(true),
    // 认证限流与临时锁定：窗口、账号/来源 IP/账号+IP 阈值与退避时长。
    // 默认值偏保守（账号失败 10 次且来自 ≥2 个来源 IP 才锁定），避免单一 IP 造成账号锁定 DoS。
    AUTH_THROTTLE_WINDOW_SECONDS: integerFromEnv(60, 86_400).default(900),
    AUTH_ACCOUNT_FAILURE_LIMIT: integerFromEnv(2, 100).default(10),
    AUTH_ACCOUNT_DISTINCT_IP_MIN: integerFromEnv(1, 10).default(2),
    AUTH_PAIR_FAILURE_LIMIT: integerFromEnv(1, 100).default(10),
    AUTH_IP_FAILURE_LIMIT: integerFromEnv(2, 1_000).default(30),
    AUTH_LOCK_BASE_SECONDS: integerFromEnv(1, 3_600).default(30),
    AUTH_LOCK_MAX_SECONDS: integerFromEnv(60, 86_400).default(900),
    UPLOAD_MAX_BYTES: integerFromEnv(1).default(104_857_600),
    MEDIA_QUOTA_BYTES: integerFromEnv(1).default(21_474_836_480),
    SSE_MAX_CONN_PER_PROC: integerFromEnv(1, 256).default(64),
    API_HOST: nonEmptyString.default('127.0.0.1'),
    API_PORT: integerFromEnv(1, 65_535).default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    OTEL_ENABLED: booleanFromEnv.default(false),
    // `AI_*` 段由共享 `parseAiEnv` 解析（含 AI_FALLBACK_BASE_URL 与模型单价键），不在此重复定义。
    CATALOG_ENABLED: booleanFromEnv.default(true),
    CATALOG_BASE_URL: httpUrl.optional(),
    CATALOG_API_KEY: nonEmptyString.optional(),
    MODEL_GENERATION_ENABLED: booleanFromEnv.default(true),
    // 系统模型库能力开关：authoring 才注册管理端写/读路由；readonly（默认）在生产只读，
    // 管理端系统库端点整体不注册（404），避免生产误触发生成。
    CLAY_LIBRARY_MODE: z.enum(['authoring', 'readonly']).default('readonly'),
    MODEL_MAX_DOC_BYTES: integerFromEnv(1).default(262_144),
    MODEL_MAX_TRIANGLES: integerFromEnv(1).default(120_000),
    MODEL_WORKER_CONCURRENCY: integerFromEnv(1, 2).default(1),
    EMBEDDING_ENABLED: booleanFromEnv.default(false),
    EMBEDDING_MODEL: nonEmptyString.optional(),
    INDEX_VERSION: integerFromEnv(1).default(1),
    SEARCH_SYNONYM_VERSION: nonEmptyString.default('v1'),
    JOB_POLL_INTERVAL_MS: integerFromEnv(100, 5_000).default(500),
    JOB_MAX_ATTEMPTS: integerFromEnv(1, 10).default(3),
    // 单任务兜底超时：必须大于 Clay 作者 Run 墙钟 1800s，并留出渲染/评价/落库余量；
    // 32.5min 覆盖 30min Run 并留出结算/drafting 余量，避免 Job 超时先杀死 Run。
    JOB_TIMEOUT_MS: integerFromEnv(1).default(1_950_000),
    // 任务宿主并发：配置层允许 1–2（为未来租约/排他设计留值），首版 Worker 只允许 1，
    // 由 loadConfig 在 worker 上下文做二次校验（见 backend.md §7.1「首版不允许 >1」）。
    WORKER_CONCURRENCY: integerFromEnv(1, 2).default(1),
    WORKER_SHUTDOWN_GRACE_MS: integerFromEnv(0).default(60_000),
    // Worker 内置定时器：总开关与周期（毫秒）。默认开启；周期下限 1 分钟防止误配高频。
    WORKER_SCHEDULERS_ENABLED: booleanFromEnv.default(true),
    MEDIA_GC_INTERVAL_MS: integerFromEnv(60_000).default(3_600_000),
    OPS_CLEANUP_INTERVAL_MS: integerFromEnv(60_000).default(86_400_000),
    SEARCH_REINDEX_INTERVAL_MS: integerFromEnv(60_000).default(86_400_000),
    // 保留策略（天）：ops.cleanup 每日分批清理终结态任务/Run 与过期幂等键；进行中/未过期永不删除。
    RETENTION_JOBS_DAYS: integerFromEnv(1, 3_650).default(30),
    RETENTION_RUNS_DAYS: integerFromEnv(1, 3_650).default(90),
    RETENTION_IDEMPOTENCY_DAYS: integerFromEnv(1, 3_650).default(7),
    // 家庭注销冷静期到期执行（默认关闭）：开关 + 备份门两项同时为真才允许物理删除。
    // 开启前置由运维保证：先完成 `ops backup` + `ops verify` 的已验证 OSS 备份。
    FAMILY_DELETION_ENABLED: booleanFromEnv.default(false),
    FAMILY_DELETION_BACKUP_CONFIRMED: booleanFromEnv.default(false),
    OPS_OPERATOR_ID: nonEmptyString.optional(),
    BACKUP_ENCRYPTION_KEY: nonEmptyString.optional(),
    // 运维中心：本机控制代理的 Unix socket（API 容器只读挂载运行目录，不挂载队列/状态目录）。
    // 路径只用于连接代理，不进入响应/日志。
    OPS_CONTROL_SOCKET: nonEmptyString.default('/run/guiwei-ops/control.sock'),
    // 系统库 Library Release artifact 根目录（导出写入、导入读取）；不写 Git。
    OPS_LIBRARY_ARTIFACT_DIR: nonEmptyString.default('.artifacts/library'),
  });

/** 通过校验的原始环境变量（扁平、类型转换后）。 */
export type Env = z.infer<typeof EnvSchema>;

/** 数据库配置分组。 */
export interface DatabaseConfig {
  /** PostgreSQL 连接串；只允许来自环境变量，禁止写入日志。 */
  readonly url: string;
  /** API 连接池上限；Worker 由部署固定为更小值（见 backend.md §6.3）。 */
  readonly poolSize: number;
  /** 连接级语句超时（毫秒；缺省 15s）；结构 apply 等长事务在调用处显式覆盖。 */
  readonly statementTimeoutMs: number;
  /** 连接级锁等待超时（毫秒；缺省 2s），避免无限等待行锁。 */
  readonly lockTimeoutMs: number;
  /** 事务开启后连接空闲超时（毫秒；缺省 30s），由服务端回滚释放。 */
  readonly idleInTransactionTimeoutMs: number;
  /** 应用层事务总预算（毫秒；缺省 20s，需覆盖语句超时）。 */
  readonly transactionTimeoutMs: number;
}

/** 媒体与上传配置分组。 */
export interface MediaConfig {
  /** MediaStore 根目录；必须可写，`/readyz` 会检查。 */
  readonly root: string;
  /** 单文件上传上限（字节）。 */
  readonly uploadMaxBytes: number;
  /** 家庭媒体配额（字节）。 */
  readonly quotaBytes: number;
}

/** 会话配置分组。 */
export interface SessionConfig {
  /** 会话闲置/滑动有效期（天）；每次请求续期但不超过绝对上限。 */
  readonly ttlDays: number;
  /** 会话绝对有效期（天），从创建时间起算，续期不可突破。 */
  readonly absoluteDays: number;
  /** 会话 Cookie 是否带 Secure 并使用 `__Host-` 前缀；仅本机 HTTP 开发可关闭。 */
  readonly cookieSecure: boolean;
}

/** 认证限流与临时锁定配置（按账号/来源 IP/账号+IP 三个维度共享时间窗）。 */
export interface AuthSecurityConfig {
  /** 失败计数窗口（秒）；窗口过期后计数与退避级别重置。 */
  readonly throttleWindowSeconds: number;
  /** 账号维度失败阈值；达到阈值且来源 IP 数达到下限才锁定账号。 */
  readonly accountFailureLimit: number;
  /** 账号锁定所需的不同来源 IP 数下限；默认 2，避免单一 IP 锁定账号。 */
  readonly accountDistinctIpMin: number;
  /** 账号+IP 维度失败阈值；阻止单一来源持续爆破同一账号。 */
  readonly pairFailureLimit: number;
  /** IP 维度失败阈值；阻止单一来源横向尝试多个账号。 */
  readonly ipFailureLimit: number;
  /** 首次锁定/账号+IP 锁定的基础退避秒数。 */
  readonly lockBaseSeconds: number;
  /** 锁定退避上限（秒）；账号锁定按 2 的幂递增，IP 锁定为基线的 2 倍。 */
  readonly lockMaxSeconds: number;
}

/** API 传输层配置分组。 */
export interface ApiConfig {
  /** 监听地址；容器内为 0.0.0.0，本机开发默认 127.0.0.1（不得默认暴露到局域网）。 */
  readonly host: string;
  /** 监听端口；仅宿主入口回环/本机隧道访问，默认 3000。 */
  readonly port: number;
  /** 每 API 进程允许的 SSE 连接上限。 */
  readonly sseMaxConnections: number;
}

/** 可观测性配置分组。 */
export interface ObservabilityConfig {
  /** 结构化日志级别。 */
  readonly logLevel: Env['LOG_LEVEL'];
  /** 是否启用 OpenTelemetry 追踪（可选能力，关闭时不影响主流程）。 */
  readonly otelEnabled: boolean;
  /** 日志/错误脱敏字段路径清单；由 logger 与错误映射共享同一来源。 */
  readonly redactPaths: readonly string[];
}

/** AI Provider 配置分组。 */
export interface AiConfig {
  /** 部署级 AI 总开关（kill switch）；关闭时不调用任何 Provider。 */
  readonly enabled: boolean;
  /** 主 Provider 标识（如 `deepseek`）。 */
  readonly providerPrimary: string;
  /** 直接回退 Provider 标识（addition-only；不级联）。 */
  readonly providerFallback: string;
  /** Provider 网关地址；为空时使用适配器默认地址。 */
  readonly baseUrl: string | undefined;
  /** 回退 Provider 基地址；缺省回落 `baseUrl`（MiMo 直连时可独立配置）。 */
  readonly fallbackBaseUrl: string | undefined;
  /** 主 Provider 密钥；由 AI_PRIMARY_API_KEY 或兼容别名 AI_API_KEY 解析。 */
  readonly primaryApiKey: string | undefined;
  /** 回退 Provider 密钥；未配置时回退不可用，调用按显式降级返回。 */
  readonly fallbackApiKey: string | undefined;
  /** 能力模型名；未配置时使用 Provider 默认值或作者 Profile 常量。 */
  readonly models: {
    readonly chat: string | undefined;
    /** 作者模型；未配置时 `model.author` 复用 `chat`。 */
    readonly author: string | undefined;
    readonly vision: string | undefined;
    readonly embed: string | undefined;
  };
  /**
   * 作者首次调用（规划/理解）思考强度；`undefined` 表示使用作者 Profile 默认 `max`。
   *
   * @remarks 只传给 `clay-author` 的模型回合端口；评价模型保持自身生成参数。
   */
  readonly authorPlanReasoningEffort: LlmReasoningEffort | undefined;
  /**
   * 作者工具结果后调用（写源码/修正）思考强度；`undefined` 表示使用作者 Profile 默认 `max`。
   *
   * @remarks 只传给 `clay-author` 的模型回合端口；默认不做工具轮降档；评价模型保持自身生成参数。
   */
  readonly authorToolReasoningEffort: LlmReasoningEffort | undefined;
  /**
   * 作者单次输出 token 上限覆盖；`undefined` 表示使用作者 Profile 默认 384000。
   *
   * @remarks 思考与正文共享该预算，必须容纳 max 思考与完整源码。
   */
  readonly authorMaxOutputTokens: number | undefined;
  /**
   * 评价单次输出 token 上限覆盖；`undefined` 表示使用评价 Profile 默认 384000。
   *
   * @remarks 只传给 `clay-evaluate/9` 评价端口；结构化 JSON 与可能共享预算的思考必须容纳在内（上限 384000）。
   */
  readonly evaluationMaxOutputTokens: number | undefined;
  /** 模型单价（micros；缺省 0，仅计量 token/图片数、不计成本）。 */
  readonly prices: {
    /** 输入 token 单价：micros / 百万 token。 */
    readonly inputMicrosPerMillionTokens: number;
    /** 输出 token 单价：micros / 百万 token。 */
    readonly outputMicrosPerMillionTokens: number;
    /** 图片单价：micros / 张。 */
    readonly imageMicrosPerImage: number;
  };
}

/** 商品目录配置分组。 */
export interface CatalogConfig {
  /** 部署级商品目录开关；关闭时第三方不调用，本地目录与永久缓存仍可读。 */
  readonly enabled: boolean;
  /** 第三方目录完整接入点地址（含 `/66-22`）；缺省为 ShowAPI 66-22 商品条码接入点。 */
  readonly baseUrl: string;
  /** 第三方目录密钥；缺失时第三方目录关闭，只读本地目录与永久缓存。 */
  readonly apiKey: string | undefined;
}

/** 系统模型库运行模式：`authoring` 允许管理端生成/审批；`readonly` 生产只读。 */
export type ClayLibraryMode = 'authoring' | 'readonly';

/** 模型与渲染配置分组。 */
export interface ModelConfig {
  /** 家庭模型生成总开关。 */
  readonly generationEnabled: boolean;
  /** 系统模型库模式（`CLAY_LIBRARY_MODE`）。 */
  readonly libraryMode: ClayLibraryMode;
  /** 单个 ModelDocument 体积上限（字节）。 */
  readonly maxDocumentBytes: number;
  /** 单模型面数预算。 */
  readonly maxTriangles: number;
  /** 模型派生 Worker 并发上限（≤2，首版固定 1）。 */
  readonly workerConcurrency: number;
}

/** 检索配置分组。 */
export interface SearchConfig {
  /** 语义检索开关；开启才需要 pgvector 与 0011 条件迁移。 */
  readonly embeddingEnabled: boolean;
  /** 向量模型名；切换模型必须整表重建索引。 */
  readonly embeddingModel: string | undefined;
  /** 索引版本；变更触发重建。 */
  readonly indexVersion: number;
  /** 同义词/词典版本。 */
  readonly synonymVersion: string;
}

/** 任务与 Worker 配置分组。 */
export interface JobsConfig {
  /** Worker 轮询间隔（毫秒）。 */
  readonly pollIntervalMs: number;
  /** 任务默认重试上限。 */
  readonly maxAttempts: number;
  /** 兜底任务超时（毫秒）。 */
  readonly timeoutMs: number;
  /**
   * 任务宿主并发上限；配置层允许 1–2，但首版 Worker 只支持 1。
   *
   * @remarks 与 `models.workerConcurrency`（模型派生渲染 worker 的并发，配置键
   * `MODEL_WORKER_CONCURRENCY`）是两个独立概念：前者是任务宿主进程并发，后者是模型派生任务内部并发。
   */
  readonly workerConcurrency: number;
  /** 优雅停机在途任务等待上限（毫秒）。 */
  readonly shutdownGraceMs: number;
  /** 内置定时器总开关（`WORKER_SCHEDULERS_ENABLED`）。 */
  readonly schedulersEnabled: boolean;
  /** `media.gc` 周期（毫秒）。 */
  readonly mediaGcIntervalMs: number;
  /** `ops.cleanup` 周期（毫秒）。 */
  readonly opsCleanupIntervalMs: number;
  /** `search.reindex.family` 对账周期（毫秒）。 */
  readonly searchReindexIntervalMs: number;
}

/** 运维与离线 CLI 配置分组。 */
export interface OpsConfig {
  /** 离线操作者身份；CLI 写审计时必填，服务进程可缺省。 */
  readonly operatorId: string | undefined;
  /** 备份加密密钥；仅主机备份脚本使用，不进入业务进程日志。 */
  readonly backupEncryptionKey: string | undefined;
  /** 本机控制代理 Unix socket（宿主 systemd 单元监听；API 容器只读挂载运行目录）。 */
  readonly controlSocket: string;
  /** Library Release artifact 根目录（导出/导入；不写 Git）。 */
  readonly libraryArtifactDir: string;
}

/** 保留策略配置分组（`ops.cleanup` 清理窗口）。 */
export interface RetentionConfig {
  /** 终结态任务保留天数（级联 job_events/关联 Run）。 */
  readonly jobsDays: number;
  /** 终结态 Run 保留天数。 */
  readonly runsDays: number;
  /** 过期幂等键保留天数（按 `expires_at`）。 */
  readonly idempotencyDays: number;
  /**
   * 家庭注销冷静期到期执行开关（`FAMILY_DELETION_ENABLED` 与 `FAMILY_DELETION_BACKUP_CONFIRMED`
   * 同时为真才为 true；默认 false）。
   *
   * @remarks 关闭时 `family-deletion` 清理目标仍被每日编排，但显式报告 skipped、不删除任何数据。
   */
  readonly familyDeletionEnabled: boolean;
}

/** 应用配置：启动校验后不可变，按部署层级分组。 */
export interface Config {
  readonly nodeEnv: Env['NODE_ENV'];
  readonly context: ConfigContext;
  /** WebAuthn RP Origin / Cookie 域 / 链接生成基准；服务进程必填。 */
  readonly publicOrigin: string | undefined;
  /**
   * 公开 CDN 基址（`CDN_BASE_URL`）；未配置时为空。
   *
   * @remarks 只用于生成图片/模型资产的公开能力 URL；认证、Cookie 与私有下载仍走 `PUBLIC_ORIGIN`。
   */
  readonly cdnBaseUrl: string | undefined;
  readonly database: DatabaseConfig;
  readonly media: MediaConfig;
  readonly session: SessionConfig;
  readonly authSecurity: AuthSecurityConfig;
  readonly api: ApiConfig;
  readonly observability: ObservabilityConfig;
  readonly ai: AiConfig;
  readonly catalog: CatalogConfig;
  readonly models: ModelConfig;
  readonly search: SearchConfig;
  readonly jobs: JobsConfig;
  readonly ops: OpsConfig;
  /** 保留策略窗口（ops.cleanup）。 */
  readonly retention: RetentionConfig;
}

/**
 * 日志与错误响应中必须脱敏的字段路径。
 *
 * @remarks 覆盖 Cookie、Authorization、会话令牌、密码/恢复码哈希、邀请令牌、AI/目录/备份密钥与数据库连接串。
 * logger 的 redact 配置、Problem+JSON 序列化、审计摘要都从这里取清单，避免多处遗漏。
 */
export const LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'DATABASE_URL',
  'POSTGRES_PASSWORD',
  'SESSION_SECRET',
  'AI_API_KEY',
  'AI_PRIMARY_API_KEY',
  'AI_FALLBACK_API_KEY',
  'CATALOG_API_KEY',
  'BACKUP_ENCRYPTION_KEY',
  'RENDERER_TOKEN',
  'OSS_ACCESS_KEY_ID',
  'OSS_ACCESS_KEY_SECRET',
  'ALIBABA_CLOUD_ACCESS_KEY_ID',
  'ALIBABA_CLOUD_ACCESS_KEY_SECRET',
  'password',
  'passwordHash',
  'token',
  'tokenHash',
  'recoveryCode',
  'codeHash',
  'sessionToken',
  'cookie',
  'authorization',
  'apiKey',
  'passphrase',
  'privateKey',
  'clientSecret',
];

/** 配置校验错误：聚合所有问题项，只包含键路径与原因，不包含环境变量值。 */
export class ConfigError extends Error {
  /** 供日志/CLI 展示的问题列表（键路径: 原因）。 */
  readonly issues: readonly string[];

  /**
   * @param issues 配置问题列表（已脱敏，不含任何值）。
   */
  constructor(issues: readonly string[]) {
    super(`部署配置校验失败（${issues.length} 项）：\n${issues.map((issue) => `- ${issue}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * 把 Zod 校验问题映射为「键路径: 原因」文本。
 *
 * @param error Zod 校验错误。
 * @returns 已脱敏的问题列表；不包含输入值。
 */
function formatIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    return `${path}: ${issue.message}`;
  });
}

/**
 * 从环境变量加载并校验部署配置。
 *
 * @param rawEnv 环境变量来源，默认 `process.env`；测试可注入显式对象。
 * @param context 进程角色：`api`/`worker` 校验 Web 与媒体必填项；`cli` 只要求数据库连接与 operator 身份。
 * @returns 不可变的分组配置对象。
 * @throws {@link ConfigError} 任一必填项缺失、类型非法或跨字段约束不满足。
 */
export function loadConfig(
  rawEnv: NodeJS.ProcessEnv = process.env,
  context: ConfigContext = 'api',
): Config {
  const parsed = EnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    throw new ConfigError(formatIssues(parsed.error));
  }
  const env = parsed.data;
  const issues: string[] = [];
  let aiEnv: ResolvedAiEnv;
  try {
    aiEnv = parseAiEnv(rawEnv);
  } catch (error) {
    throw new ConfigError([error instanceof Error ? error.message : 'AI 环境配置非法']);
  }

  if (context !== 'cli' && env.PUBLIC_ORIGIN === undefined) {
    issues.push('PUBLIC_ORIGIN: api/worker 进程必填（WebAuthn Origin 与 Cookie 域）');
  }
  if (context !== 'cli' && aiEnv.enabled && aiEnv.primaryApiKey === null) {
    issues.push(
      'AI_PRIMARY_API_KEY: AI_ENABLED 开启的 api/worker 进程必须提供 AI_PRIMARY_API_KEY（或兼容别名 AI_API_KEY）',
    );
  }
  // 条件迁移与检索索引写入依赖 embedding 模型名；无论进程角色都必须显式配置。
  if (env.EMBEDDING_ENABLED && env.EMBEDDING_MODEL === undefined) {
    issues.push('EMBEDDING_MODEL: EMBEDDING_ENABLED 开启时必须指定（切换模型需整表重建索引）');
  }
  // 首版 Worker 固定单并发（无租约/排他领取设计）：配置 2 会通过 schema（为未来留值）但拒绝启动。
  if (context === 'worker' && env.WORKER_CONCURRENCY !== 1) {
    issues.push(
      'WORKER_CONCURRENCY: 首版 Worker 仅支持单并发（=1）；>1 需要租约/排他领取设计后另行启用',
    );
  }
  if (env.AUTH_LOCK_MAX_SECONDS < env.AUTH_LOCK_BASE_SECONDS) {
    issues.push('AUTH_LOCK_MAX_SECONDS: 必须 ≥ AUTH_LOCK_BASE_SECONDS');
  }
  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return Object.freeze({
    nodeEnv: env.NODE_ENV,
    context,
    publicOrigin: env.PUBLIC_ORIGIN,
    cdnBaseUrl: env.CDN_BASE_URL,
    database: Object.freeze({
      url: env.DATABASE_URL,
      poolSize: env.PG_POOL_SIZE,
      statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
      lockTimeoutMs: env.DB_LOCK_TIMEOUT_MS,
      idleInTransactionTimeoutMs: env.DB_IDLE_IN_TRANSACTION_TIMEOUT_MS,
      transactionTimeoutMs: env.DB_TRANSACTION_TIMEOUT_MS,
    }),
    media: Object.freeze({
      root: env.MEDIA_ROOT,
      uploadMaxBytes: env.UPLOAD_MAX_BYTES,
      quotaBytes: env.MEDIA_QUOTA_BYTES,
    }),
    session: Object.freeze({
      ttlDays: env.SESSION_TTL_DAYS,
      absoluteDays: env.SESSION_ABSOLUTE_DAYS,
      cookieSecure: env.SESSION_COOKIE_SECURE,
    }),
    authSecurity: Object.freeze({
      throttleWindowSeconds: env.AUTH_THROTTLE_WINDOW_SECONDS,
      accountFailureLimit: env.AUTH_ACCOUNT_FAILURE_LIMIT,
      accountDistinctIpMin: env.AUTH_ACCOUNT_DISTINCT_IP_MIN,
      pairFailureLimit: env.AUTH_PAIR_FAILURE_LIMIT,
      ipFailureLimit: env.AUTH_IP_FAILURE_LIMIT,
      lockBaseSeconds: env.AUTH_LOCK_BASE_SECONDS,
      lockMaxSeconds: env.AUTH_LOCK_MAX_SECONDS,
    }),
    api: Object.freeze({
      host: env.API_HOST,
      port: env.API_PORT,
      sseMaxConnections: env.SSE_MAX_CONN_PER_PROC,
    }),
    observability: Object.freeze({
      logLevel: env.LOG_LEVEL,
      otelEnabled: env.OTEL_ENABLED,
      redactPaths: LOG_REDACT_PATHS,
    }),
    ai: Object.freeze({
      enabled: aiEnv.enabled,
      providerPrimary: aiEnv.primaryProvider,
      providerFallback: aiEnv.fallbackProvider ?? 'mimo',
      baseUrl: aiEnv.baseUrl ?? undefined,
      fallbackBaseUrl: aiEnv.effectiveFallbackBaseUrl ?? undefined,
      primaryApiKey: aiEnv.primaryApiKey ?? undefined,
      fallbackApiKey: aiEnv.fallbackApiKey ?? undefined,
      models: Object.freeze({
        chat: aiEnv.modelChat ?? undefined,
        author: aiEnv.modelAuthor ?? undefined,
        vision: aiEnv.modelVision ?? undefined,
        embed: aiEnv.modelEmbed ?? undefined,
      }),
      authorPlanReasoningEffort: aiEnv.authorPlanReasoningEffort ?? undefined,
      authorToolReasoningEffort: aiEnv.authorToolReasoningEffort ?? undefined,
      authorMaxOutputTokens: aiEnv.authorMaxOutputTokens ?? undefined,
      evaluationMaxOutputTokens: aiEnv.evaluationMaxOutputTokens ?? undefined,
      prices: Object.freeze({
        inputMicrosPerMillionTokens:
          aiEnv.prices.inputMicrosPerMillionTokens ??
          AI_MODEL_PRICE_DEFAULTS.inputMicrosPerMillionTokens,
        outputMicrosPerMillionTokens:
          aiEnv.prices.outputMicrosPerMillionTokens ??
          AI_MODEL_PRICE_DEFAULTS.outputMicrosPerMillionTokens,
        imageMicrosPerImage:
          aiEnv.prices.imageMicrosPerImage ?? AI_MODEL_PRICE_DEFAULTS.imageMicrosPerImage,
      }),
    }),
    catalog: Object.freeze({
      enabled: env.CATALOG_ENABLED,
      baseUrl: env.CATALOG_BASE_URL ?? DEFAULT_CATALOG_BASE_URL,
      apiKey: env.CATALOG_API_KEY,
    }),
    models: Object.freeze({
      generationEnabled: env.MODEL_GENERATION_ENABLED,
      libraryMode: env.CLAY_LIBRARY_MODE,
      maxDocumentBytes: env.MODEL_MAX_DOC_BYTES,
      maxTriangles: env.MODEL_MAX_TRIANGLES,
      workerConcurrency: env.MODEL_WORKER_CONCURRENCY,
    }),
    search: Object.freeze({
      embeddingEnabled: env.EMBEDDING_ENABLED,
      embeddingModel: env.EMBEDDING_MODEL,
      indexVersion: env.INDEX_VERSION,
      synonymVersion: env.SEARCH_SYNONYM_VERSION,
    }),
    jobs: Object.freeze({
      pollIntervalMs: env.JOB_POLL_INTERVAL_MS,
      maxAttempts: env.JOB_MAX_ATTEMPTS,
      timeoutMs: env.JOB_TIMEOUT_MS,
      workerConcurrency: env.WORKER_CONCURRENCY,
      shutdownGraceMs: env.WORKER_SHUTDOWN_GRACE_MS,
      schedulersEnabled: env.WORKER_SCHEDULERS_ENABLED,
      mediaGcIntervalMs: env.MEDIA_GC_INTERVAL_MS,
      opsCleanupIntervalMs: env.OPS_CLEANUP_INTERVAL_MS,
      searchReindexIntervalMs: env.SEARCH_REINDEX_INTERVAL_MS,
    }),
    ops: Object.freeze({
      operatorId: env.OPS_OPERATOR_ID,
      backupEncryptionKey: env.BACKUP_ENCRYPTION_KEY,
      controlSocket: env.OPS_CONTROL_SOCKET,
      libraryArtifactDir: env.OPS_LIBRARY_ARTIFACT_DIR,
    }),
    retention: Object.freeze({
      jobsDays: env.RETENTION_JOBS_DAYS,
      runsDays: env.RETENTION_RUNS_DAYS,
      idempotencyDays: env.RETENTION_IDEMPOTENCY_DAYS,
      // 备份门：两个开关必须同时为真；只写一个不会执行删除（fail-closed）。
      familyDeletionEnabled:
        env.FAMILY_DELETION_ENABLED && env.FAMILY_DELETION_BACKUP_CONFIRMED,
    }),
  });
}

/**
 * 读取离线 CLI 必填的操作者身份。
 *
 * @remarks 所有运维命令写审计时必须带 operator；缺失时显式失败，不允许匿名执行。
 * 与 API 启动校验分离，因为服务进程本身不需要该键。
 *
 * @throws {@link ConfigError} 未配置 `OPS_OPERATOR_ID` 时抛出。
 */
export function requireOperatorId(config: Config): string {
  if (config.ops.operatorId === undefined) {
    throw new ConfigError(['OPS_OPERATOR_ID: 离线运维命令必填（用于写审计操作者身份）']);
  }
  return config.ops.operatorId;
}
