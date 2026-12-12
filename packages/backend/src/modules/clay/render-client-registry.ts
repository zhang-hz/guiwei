/**
 * 客户端渲染注册表：会话绑定的在线客户端、心跳租约、版本校验与单任务串行领取。
 *
 * 职责：对 API 路由提供稳定的注册表 API（注册/心跳/下线/领取/取消确认/过期清理），
 * 内部复用 `render-lease.ts` 的租约状态机与 SQL 仓储；本文件只做输入收敛与版本清单暴露。
 *
 * 边界：不做 HTTP/鉴权（由 API 路由负责）；不直接渲染；不写媒体。
 * 依赖方向：依赖 `render-lease.ts` / `render-lease-repository.ts`，禁止被它们反向依赖。
 *
 * 关键不变量：
 * - 客户端行按 `family+user+clientKey` 幂等复用，注册一律重新绑定当前登录会话；
 * - 版本与服务端期望清单不一致时注册/领取失败并标记 needReload，绝不派发旧版本任务；
 * - 同一客户端同时最多一个在途任务（严格串行）。
 */
import type { SqlExecutor } from '../../db/query.js';
import type {
  ClayRenderClientRegisterRequest,
  ClayRenderClientRegisterResponse,
  ClayRenderClaimResponse,
  ClayRenderClientPurpose,
  ClayRenderHeartbeatRequest,
  ClayRenderHeartbeatResponse,
  ClayRenderVersionManifestResponse,
} from '@guiwei/shared/schemas/clay-render-client';
import {
  CLAY_CLIENT_RENDERER_VERSION,
  CLAY_RENDER_VERSION_MANIFEST,
} from '@guiwei/shared/schemas/clay-render-client';
import {
  acknowledgeCanceledRenderTask,
  claimRenderLeaseTask,
  heartbeatRenderClient,
  registerRenderClient,
  releaseRenderClient,
  type ClayRenderLeaseDeps,
} from './render-lease.js';
import {
  expireStaleRenderClients,
  type ClayRenderClientRow,
} from './render-lease-repository.js';

/** 注册表依赖：租约配置/仓储/媒体端口与可注入时钟。 */
export type RenderClientRegistryDeps = ClayRenderLeaseDeps;

/**
 * 服务端期望版本清单（客户端注册前比对；版本不一致时页面一次性刷新）。
 *
 * @returns 清单响应（协议版本/期望版本/服务端时间）。
 */
export function renderVersionManifest(nowMs: number = Date.now()): ClayRenderVersionManifestResponse {
  return {
    protocolVersion: 1,
    expected: { ...CLAY_RENDER_VERSION_MANIFEST },
    clientRendererVersion: CLAY_CLIENT_RENDERER_VERSION,
    serverTimeMs: nowMs,
  };
}

/** 客户端渲染注册表。 */
export class RenderClientRegistry {
  private readonly deps: RenderClientRegistryDeps;

  /**
   * @param deps 租约配置与仓储依赖（API/worker 组合根注入）。
   */
  public constructor(deps: RenderClientRegistryDeps) {
    this.deps = deps;
  }

  /** 当前依赖（只读；测试/诊断）。 */
  public getDeps(): RenderClientRegistryDeps {
    return this.deps;
  }

  /** 版本清单响应（客户端注册前拉取）。 */
  public versionManifest(): ClayRenderVersionManifestResponse {
    return renderVersionManifest((this.deps.now ?? (() => new Date()))().getTime());
  }

  /**
   * 注册/复用渲染客户端。
   *
   * @param executor 事务执行器。
   * @param input 家庭/用户/会话与注册体。
   * @returns 客户端行与注册响应。
   * @throws {import('./render-lease.js').ClayRenderLeaseError} 版本不一致（409 + needReload）。
   */
  public register(
    executor: SqlExecutor,
    input: {
      readonly familyId: string;
      readonly userId: string;
      readonly sessionId: string;
      readonly request: ClayRenderClientRegisterRequest;
    },
  ): Promise<{ readonly client: ClayRenderClientRow; readonly response: ClayRenderClientRegisterResponse }> {
    return registerRenderClient(this.deps, executor, input);
  }

  /**
   * 心跳（刷新在线租约与在途任务租约）。
   *
   * @returns 心跳响应（revoke/needReload/canceledTaskIds）。
   */
  public heartbeat(
    executor: SqlExecutor,
    input: {
      readonly clientId: string;
      readonly familyId: string;
      readonly sessionId: string;
      readonly request: ClayRenderHeartbeatRequest;
    },
  ): Promise<ClayRenderHeartbeatResponse> {
    return heartbeatRenderClient(this.deps, executor, input);
  }

  /**
   * 下线（尽力释放租约）。
   *
   * @param executor 事务执行器。
   * @param input 客户端/家庭/会话。
   */
  public deregister(
    executor: SqlExecutor,
    input: { readonly clientId: string; readonly familyId: string; readonly sessionId: string },
  ): Promise<void> {
    return releaseRenderClient(this.deps, executor, input);
  }

  /**
   * 领取一个任务（严格串行；无任务时返回 task=null）。
   *
   * @param executor 事务执行器。
   * @param input 客户端/家庭/会话/用途过滤。
   * @returns 领取响应。
   */
  public claim(
    executor: SqlExecutor,
    input: {
      readonly clientId: string;
      readonly familyId: string;
      readonly sessionId: string;
      readonly purpose?: ClayRenderClientPurpose;
    },
  ): Promise<ClayRenderClaimResponse> {
    return claimRenderLeaseTask(this.deps, executor, input);
  }

  /**
   * 确认取消（服务端兜底后客户端停止渲染并释放占用）。
   *
   * @returns 是否确认成功。
   */
  public acknowledgeCancel(
    executor: SqlExecutor,
    input: { readonly clientId: string; readonly familyId: string; readonly sessionId: string; readonly taskId: string },
  ): Promise<boolean> {
    return acknowledgeCanceledRenderTask(this.deps, executor, input);
  }

  /**
   * 过期客户端清理（心跳丢失/关闭页面；租约到期后不再派发）。
   *
   * @param executor 事务执行器。
   * @returns 置 offline 的客户端数。
   */
  public async expireStale(executor: SqlExecutor): Promise<number> {
    const now = (this.deps.now ?? (() => new Date()))();
    return expireStaleRenderClients(executor, now);
  }
}
