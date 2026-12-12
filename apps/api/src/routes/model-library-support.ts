/**
 * 模型库路由服务装配与传输层辅助：懒装配服务集合、执行者快照、If-Match 与游标错误映射。
 *
 * 职责：把 `ApiDependencies`（UoW、会话）适配为模型库服务依赖；统一构造执行者快照、
 * `If-Match` 版本解析与游标解码失败映射；路由文件只描述端点编排。
 *
 * 边界：不写 SQL、不执行业务规则；不改变 auth 标签语义（由 `defineRoute` 处理）。
 * 依赖方向：`@guiwei/backend`、API 插件；禁止路由间互相 import 业务实现。
 *
 * 关键不变量：
 * - 执行者家庭/角色只来自服务端会话，绝不读取请求体/查询参数；
 * - 版本化写缺少 `If-Match` 返回 428 `PRECONDITION_REQUIRED`，非法格式 422 `VALIDATION_FAILED`；
 * - 内容生产链端口默认由组合根装配（生成/继续/检查/取消不再 503）；端口缺失或部署关闭 AI 时
 *   生成命令仍 fail-closed 503 `NOT_READY`，不静默降级。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11；
 * `docs/architecture/implementation/data-and-api.md` §6。
 */
import { createHash } from 'node:crypto';

import {
  clay,
  createItemModelBindingPort,
  createMediaModelAssetPort,
} from '@guiwei/backend';
import type { FastifyRequest } from 'fastify';

import type { ApiDependencies, SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { parseIfMatchVersion } from '../plugins/etag.js';
import { requireScope } from '../plugins/session.js';
import { mediaServices } from './media.js';

/** 服务缓存：同一依赖容器复用一份服务图。 */
const servicesByDeps = new WeakMap<ApiDependencies, clay.ModelLibraryServices>();

/** 模型库服务依赖覆盖（测试可注入内容链端口）。 */
export interface ModelLibraryServiceOverrides {
  /** 内容生产链端口覆盖；缺省使用组合根默认装配（任务/Run 服务 + 部署开关）。 */
  readonly generation?: clay.ModelGenerationPort;
}

/** 按依赖容器缓存捕获的覆盖项（同一容器只装配一次）。 */
const overridesByDeps = new WeakMap<ApiDependencies, ModelLibraryServiceOverrides>();

/**
 * 注册模型库服务依赖覆盖（仅测试/后续装配使用；必须在首次读取服务前调用）。
 *
 * @param deps API 依赖容器。
 * @param overrides 端口覆盖。
 */
export function configureModelLibraryServices(
  deps: ApiDependencies,
  overrides: ModelLibraryServiceOverrides,
): void {
  overridesByDeps.set(deps, overrides);
  servicesByDeps.delete(deps);
}

/**
 * 读取/创建模型库服务集合。
 *
 * @param deps API 依赖容器。
 * @returns 模型库服务集合。
 */
export function modelLibraryServices(deps: ApiDependencies): clay.ModelLibraryServices {
  const existing = servicesByDeps.get(deps);
  if (existing !== undefined) {
    return existing;
  }
  const overrides = overridesByDeps.get(deps) ?? {};
  const generation =
    overrides.generation ??
    clay.createModelLibraryGenerationPort({
      pool: deps.pool,
      jobs: deps.jobs,
      runs: deps.runs,
      aiEnabled: deps.config.ai.enabled,
      generationEnabled: deps.config.models.generationEnabled,
    });
  const created = clay.createModelLibraryServices({
    uow: deps.uow,
    // 端口实现位于各自领域模块；类型参数按模型库端口契约收窄（结构相同的两个执行器接口）。
    binding: createItemModelBindingPort() as unknown as clay.ModelBindingPort,
    // 导入暂存需要媒体存储写入；资产端口其余能力只读。
    assets: createMediaModelAssetPort(mediaServices(deps).store) as unknown as clay.ModelAssetPort,
    generation,
    ...(deps.logger === undefined ? {} : { logger: deps.logger }),
    ...(deps.clock === undefined ? {} : { clock: deps.clock }),
  });
  servicesByDeps.set(deps, created);
  return created;
}

/**
 * 由会话构造模型库执行者快照。
 *
 * @param session 已认证会话。
 * @returns 执行者快照。
 * @throws {@link HttpError} 缺少家庭作用域时 403 `FORBIDDEN`。
 */
export function actorOf(session: SessionContext): clay.ModelLibraryActor {
  const scope = requireScope(session);
  return {
    userId: scope.userId,
    memberId: scope.memberId,
    familyId: scope.familyId,
    role: scope.role,
  };
}

/**
 * 解析并校验 `If-Match` 版本。
 *
 * @param request Fastify 请求。
 * @returns 期望实体版本。
 * @throws {@link HttpError} 缺失 428；格式非法 422。
 */
export function requireIfMatch(request: FastifyRequest): number {
  const raw = request.headers['if-match'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (header === undefined || header.trim().length === 0) {
    throw new HttpError('PRECONDITION_REQUIRED', '写操作必须携带 If-Match: W/"<version>"');
  }
  const version = parseIfMatchVersion(header);
  if (version === null || version < 1) {
    throw new HttpError('VALIDATION_FAILED', 'If-Match 必须形如 W/"<version>"');
  }
  return version;
}

/**
 * 解码模型库游标（目录/工作台共用）。
 *
 * @param cursor 原始游标；undefined 表示首页。
 * @returns 解码后的位置；非法游标 400 `INVALID_CURSOR`。
 */
export function decodeCursorOrThrow(
  cursor: string | undefined,
): { readonly updatedAt: Date; readonly id: string } | null {
  if (cursor === undefined) {
    return null;
  }
  const decoded = clay.decodeCatalogCursor(cursor);
  if (decoded === null) {
    throw new HttpError('INVALID_CURSOR', '分页游标损坏或与当前筛选组合不匹配');
  }
  return decoded;
}

/**
 * 安全读取会话（defineRoute 的 member/editor/admin 标签保证存在）。
 *
 * @param session 路由上下文中的会话。
 * @returns 已认证会话。
 * @throws {@link HttpError} 缺失时 401。
 */
export function currentSession(session: SessionContext | undefined): SessionContext {
  if (session === undefined) {
    throw new HttpError('AUTH_REQUIRED', '需要先登录');
  }
  return session;
}

/**
 * 计算目录/工作台列表 ETag（内容哈希 + 目录版本）。
 *
 * @param salt 目录版本或请求谓词哈希。
 * @param body 响应体（用于内容哈希）。
 * @returns 弱 ETag。
 */
export function listEtag(salt: string, body: unknown): string {
  const hash = createHash('sha256').update(`${salt}\n${JSON.stringify(body)}`).digest('hex');
  return `W/"${hash.slice(0, 16)}"`;
}
