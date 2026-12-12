import type {
  AdminServices,
  AppLogger,
  AuthService,
  Config,
  ContainerService,
  FamilyService,
  HomeService,
  InventoryService,
  ItemService,
  LotService,
  NotifyServices,
  SceneService,
  SpaceService,
  JobsService,
  Pool,
  RunsService,
  TaxonomyService,
  UnitOfWork,
} from '@guiwei/backend';
import { createInboxCountPort, createNotifyServices, createSessionAuthResolver } from '@guiwei/backend';
import type {
  CodeService,
  LabelRendererPort,
  PrintService,
  RenderService,
  TemplateService,
} from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { FamilyScope } from '@guiwei/backend';

import { FixedWindowRateLimiter } from './plugins/rate-limit.js';

/**
 * API 依赖容器（组合根装配、插件与路由消费）。
 *
 * 职责：把配置、连接池、UoW、日志、任务/Run 服务与会话解析器显式注入 API 外壳，
 * 使传输层不读取 `process.env`、不自行创建连接池（backend.md §3.3）。
 *
 * 边界：依赖对象在应用生命周期内不可变；测试通过替换 `sessionResolver`、注入 `extensions`
 * 构造可控场景（如未认证 401、带家庭作用域的成员请求）。
 */

/** 已认证会话上下文（由认证模块解析后注入；P2 阶段为占位解析器）。 */
export interface SessionContext {
  /** 会话记录 ID（`sessions.id`），用于日志与后续会话吊销。 */
  readonly sessionId: string;
  /** 用户 ID（无家庭会话也必须有）。 */
  readonly userId: string;
  /** 家庭作用域；bootstrap 会话（尚未创建家庭）为 undefined。 */
  readonly scope?: FamilyScope;
  /** 登录方式（旧会话为 undefined）。 */
  readonly authMethod?: string | null;
  /** 最近一次 Passkey step-up 时间；undefined 表示从未/不可用。 */
  readonly stepUpAt?: Date | null;
  /** step-up 方式。 */
  readonly stepUpMethod?: string | null;
}

/** 会话解析器接口；认证模块（authFamily）实现真实版本，本任务只提供占位/测试实现。 */
export interface SessionResolver {
  /**
   * 由请求头解析当前会话。
   *
   * @param input Cookie 头（缺失时为 undefined）。
   * @returns 已认证会话；未登录/会话失效时 null。
   */
  resolve(input: { readonly cookieHeader: string | undefined }): Promise<SessionContext | null>;
}

/** SSE 连接登记器：限制单进程 SSE 连接数并保证停机时统一关闭。 */
export interface SseConnectionRegistry {
  /** 当前活跃连接数。 */
  activeCount(): number;
  /**
   * 尝试占用一个连接名额。
   *
   * @returns 允许时返回释放函数；超过上限返回 null。
   */
  tryAcquire(): (() => void) | null;
}

/** 测试/平台扩展：在生产构建中为空，仅测试注入（如 ETag/幂等/请求上下文探针路由）。 */
export type ApiExtension = (app: FastifyInstance) => void;

/** 标签域服务包（码/模板/记录 + 渲染端口）。 */
export interface LabelsServices {
  /** 码生命周期服务（发码/resolve/列表/汇总/详情/转移/退役）。 */
  readonly codes: CodeService;
  /** 模板服务（CRUD/默认/复制/预览/默认解析链）。 */
  readonly templates: TemplateService;
  /** 打印记录服务（唯一写入口 + 历史列表）。 */
  readonly prints: PrintService;
  /** 渲染服务（单件 PNG/PDF 与批量预检/生成，纯读）。 */
  readonly renders: RenderService;
  /** 渲染端口（渲染实现未装配时为 undefined：预览/渲染/记录写返回 500 LABEL_RENDER_FAILED）。 */
  readonly renderer: LabelRendererPort | undefined;
}

/** API 依赖集合。 */
export interface ApiDependencies {
  /** 部署配置（只读）。 */
  readonly config: Config;
  /** 数据库连接池。 */
  readonly pool: Pool;
  /** 事务边界。 */
  readonly uow: UnitOfWork;
  /** 结构化日志器（同时作为 Fastify 的 logger 实例）。 */
  readonly logger: AppLogger;
  /** 任务服务。 */
  readonly jobs: JobsService;
  /** Run 服务。 */
  readonly runs: RunsService;
  /** 认证服务。 */
  readonly auth: AuthService;
  /** 家庭服务。 */
  readonly family: FamilyService;
  /** 空间域服务（房间/柜体/结构）。 */
  readonly spaces: SpaceService;
  /** 容器服务（格位/收纳盒）。 */
  readonly containers: ContainerService;
  /** 场景服务（ETag/位置树/柜内分组）。 */
  readonly scenes: SceneService;
  /** 物品域服务。 */
  readonly items: ItemService;
  /** 分类/标签目录服务（系统分类只读 + 家庭分类/标签 CRUD）。 */
  readonly taxonomy: TaxonomyService;
  /** 通知域服务（列表/已读/提醒规则；未注入时由依赖工厂按 items 计数端口装配）。 */
  readonly notify: NotifyServices;
  /** 首页聚合服务。 */
  readonly home: HomeService;
  /** 管理/运维服务（未装配时管理端点为 503 NOT_READY）。 */
  readonly admin?: AdminServices;
  /** 库存服务（原子操作/阈值/流水）。 */
  readonly inventory: InventoryService;
  /** 批次服务（CRUD/FEFO）。 */
  readonly lots: LotService;
  /** 标签域服务包（码/模板/记录/渲染端口）。 */
  readonly labels: LabelsServices;
  /** 会话解析器。 */
  readonly sessionResolver: SessionResolver;
  /** 时钟注入（测试确定性）；默认系统时钟。 */
  readonly clock?: () => Date;
  /** SSE 连接登记器。 */
  readonly sseConnections: SseConnectionRegistry;
  /** 单进程限流器（写接口/搜索等端点按 §6.7 使用）。 */
  readonly rateLimiter: FixedWindowRateLimiter;
  /** 测试扩展路由（生产为空）。 */
  readonly extensions?: readonly ApiExtension[];
}

/**
 * 创建数据库会话解析器适配器：把 authFamily 的 AuthenticatedSession 映射为 API 会话上下文。
 *
 * @param config 部署配置。
 * @param pool 连接池。
 * @param uow 事务边界。
 * @returns 会话解析器（生产组合根使用）。
 */
export function createDatabaseSessionResolverAdapter(
  config: ApiDependencies['config'],
  pool: ApiDependencies['pool'],
  uow: ApiDependencies['uow'],
): SessionResolver {
  const resolver = createSessionAuthResolver({ pool, uow, config });
  return {
    async resolve(input) {
      const session = await resolver.resolve(input);
      if (session === null) {
        return null;
      }
      if (session.familyId !== null && session.memberId !== null && session.role !== null) {
        return {
          sessionId: session.sessionId,
          userId: session.userId,
          authMethod: session.authMethod ?? null,
          stepUpAt: session.stepUpAt ?? null,
          stepUpMethod: session.stepUpMethod ?? null,
          scope: {
            familyId: session.familyId,
            userId: session.userId,
            memberId: session.memberId,
            role: session.role,
          },
        };
      }
      return {
        sessionId: session.sessionId,
        userId: session.userId,
        authMethod: session.authMethod ?? null,
        stepUpAt: session.stepUpAt ?? null,
        stepUpMethod: session.stepUpMethod ?? null,
      };
    },
  };
}

/**
 * 创建静态会话解析器（仅测试/本地联调用）。
 *
 * @param session 固定会话；null 表示始终未登录。
 * @returns 会话解析器。
 */
export function createStaticSessionResolver(session: SessionContext | null): SessionResolver {
  return { resolve: async () => session };
}

/**
 * 创建 API 依赖集合的默认实现（组合根与测试共用装配逻辑）。
 *
 * @param input 必须注入的配置、连接池、UoW、日志、服务、会话解析器与可选项。
 * @returns 完整依赖集合。
 */
export function createApiDependencies(input: {
  config: ApiDependencies['config'];
  pool: ApiDependencies['pool'];
  uow: ApiDependencies['uow'];
  logger: ApiDependencies['logger'];
  jobs: ApiDependencies['jobs'];
  runs: ApiDependencies['runs'];
  auth: ApiDependencies['auth'];
  family: ApiDependencies['family'];
  spaces: ApiDependencies['spaces'];
  containers: ApiDependencies['containers'];
  scenes: ApiDependencies['scenes'];
  items: ApiDependencies['items'];
  taxonomy: ApiDependencies['taxonomy'];
  home: ApiDependencies['home'];
  inventory: ApiDependencies['inventory'];
  lots: ApiDependencies['lots'];
  labels: ApiDependencies['labels'];
  /** 通知域服务；省略时由依赖工厂以 items 只读计数端口装配默认实现。 */
  notify?: ApiDependencies['notify'];
  /** 管理/运维服务；省略表示该宿主未装配管理台。 */
  admin?: ApiDependencies['admin'];
  sessionResolver: ApiDependencies['sessionResolver'];
  sseConnections?: ApiDependencies['sseConnections'];
  rateLimiter?: ApiDependencies['rateLimiter'];
  clock?: ApiDependencies['clock'];
  extensions?: ApiDependencies['extensions'];
}): ApiDependencies {
  const clock = input.clock;
  const nowMs = clock === undefined ? Date.now : () => clock().getTime();
  return {
    config: input.config,
    pool: input.pool,
    uow: input.uow,
    logger: input.logger,
    jobs: input.jobs,
    runs: input.runs,
    auth: input.auth,
    family: input.family,
    spaces: input.spaces,
    containers: input.containers,
    scenes: input.scenes,
    items: input.items,
    taxonomy: input.taxonomy,
    home: input.home,
    inventory: input.inventory,
    lots: input.lots,
    labels: input.labels,
    notify:
      input.notify ??
      createNotifyServices({ uow: input.uow, inbox: createInboxCountPort(input.items) }),
    sessionResolver: input.sessionResolver,
    sseConnections: input.sseConnections ?? createSseConnectionRegistry(input.config.api.sseMaxConnections),
    rateLimiter: input.rateLimiter ?? new FixedWindowRateLimiter(nowMs),
    ...(input.clock === undefined ? {} : { clock: input.clock }),
    ...(input.extensions === undefined ? {} : { extensions: input.extensions }),
  };
}

/**
 * 创建 SSE 连接登记器。
 *
 * @param maxConnections 单进程上限（配置注册表 `SSE_MAX_CONN_PER_PROC`）。
 * @returns 线程安全（单事件循环内）的登记器。
 */
export function createSseConnectionRegistry(maxConnections: number): SseConnectionRegistry {
  let active = 0;
  return {
    activeCount: () => active,
    tryAcquire() {
      if (active >= maxConnections) {
        return null;
      }
      active += 1;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          active = Math.max(0, active - 1);
        }
      };
    },
  };
}

/**
 * 真实会话占位解析器：认证模块就绪前不接受任何会话。
 *
 * @returns 始终返回 null 的解析器（成员路由统一 401，健康检查公开可用）。
 */
export function createPlaceholderSessionResolver(): SessionResolver {
  return { resolve: async () => null };
}
