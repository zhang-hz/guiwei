/**
 * 模型库写路由：模型 CRUD、审核/发布/预览确认/提升、target/batch/run 工作台命令。
 *
 * 职责：写端点的传输层编排：鉴权标签、幂等键、`If-Match` 版本头、入参校验与响应状态码；
 * 事务与状态机在 `@guiwei/backend` 的模型库服务。
 *
 * 边界：不写 SQL、不直接调用仓储；DELETE 返回 204（无响应体）。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §11.3、§11.6；
 * 全局写约定见 `docs/architecture/implementation/data-and-api.md` §6.2–§6.4。
 */
import {
  API_BASE_PATH,
  AddModelTargetToBatchRequest,
  ContinueModelRunRequest,
  CreateModelBatchRequest,
  CreateModelRequest,
  CreateModelTargetRequest,
  EmptyRequest,
  ModelLibraryActionRequest,
  ModelLibraryBatchParams,
  ModelLibraryModelParams,
  ModelLibraryRevisionParams,
  ModelLibraryRunParams,
  ModelLibraryTargetParams,
  PreviewConfirmModelRequest,
  PublishModelRevisionRequest,
  ReviewModelRevisionRequest,
  StartModelRunRequest,
  UpdateModelMetadataRequest,
} from '@guiwei/shared';
import { runWithRequestContext } from '@guiwei/backend';
import type { FastifyInstance } from 'fastify';

import type { SessionContext } from '../deps.js';
import { HttpError } from '../plugins/errors.js';
import { authenticate } from '../plugins/session.js';
import { executeIdempotent } from '../plugins/idempotency.js';
import { defineRoute, parseInput } from '../plugins/validation.js';
import {
  actorOf,
  currentSession,
  modelLibraryServices,
  requireIfMatch,
} from './model-library-support.js';

/**
 * 注册模型库写路由。
 *
 * @param app Fastify 实例（依赖经 `app.deps` 注入）。
 */
export function registerModelsCommandRoutes(app: FastifyInstance): void {
  // ---------- 模型 ----------
  defineRoute(app, {
    method: 'POST',
    path: '/models',
    operation: 'models.create',
    auth: 'editor',
    body: CreateModelRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const session = currentSession(context.session);
      return modelLibraryServices(context.deps).models.createModel(
        { requestId: context.request.id, actor: actorOf(session) },
        context.input.body as CreateModelRequest,
      );
    },
  });

  defineRoute(app, {
    method: 'PATCH',
    path: '/models/:modelId',
    operation: 'models.update',
    auth: 'editor',
    params: ModelLibraryModelParams,
    body: UpdateModelMetadataRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).models.updateMetadata(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        requireIfMatch(context.request),
        context.input.body as UpdateModelMetadataRequest,
      );
    },
  });

  // DELETE 直接注册：成功响应为 204 无响应体，仍保留幂等键语义（设计 §11.3/§11.6）。
  app.delete(`${API_BASE_PATH}/models/:modelId`, async (request, reply) => {
    await runWithRequestContext({ requestId: request.id }, async () => {
      const session = await authenticate(request, app.deps, 'editor');
      const typedSession = session as SessionContext;
      const params = parseInput(ModelLibraryModelParams, request.params, 'path');
      const expectedVersion = requireIfMatch(request);
      const actor = actorOf(typedSession);
      await executeIdempotent(
        app,
        request,
        reply,
        typedSession,
        `DELETE /models/:modelId`,
        async () => {
          await modelLibraryServices(app.deps).models.deleteModel(
            { requestId: request.id, actor },
            params.modelId,
            expectedVersion,
          );
          return { statusCode: 204, body: null };
        },
      );
    });
  });

  // ---------- 审核 / 发布 / 预览确认 / 提升 ----------
  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/revisions/:contentDigest/review',
    operation: 'models.revisions.review',
    auth: 'editor',
    params: ModelLibraryRevisionParams,
    body: ReviewModelRevisionRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId, contentDigest } = context.input.params as {
        modelId: string;
        contentDigest: string;
      };
      return modelLibraryServices(context.deps).models.reviewRevision(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        contentDigest,
        context.input.body as ReviewModelRevisionRequest,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/publish',
    operation: 'models.publish',
    auth: 'editor',
    params: ModelLibraryModelParams,
    body: PublishModelRevisionRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).models.publish(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        (context.input.body as PublishModelRevisionRequest).contentDigest,
        requireIfMatch(context.request),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/preview-confirm',
    operation: 'models.previewConfirm',
    auth: 'editor',
    params: ModelLibraryModelParams,
    body: PreviewConfirmModelRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).models.previewConfirm(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        context.input.body as PreviewConfirmModelRequest,
        requireIfMatch(context.request),
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/promote',
    operation: 'models.promote',
    auth: 'admin',
    params: ModelLibraryModelParams,
    body: EmptyRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).models.promote(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        requireIfMatch(context.request),
      );
    },
  });

  // ---------- target / run ----------
  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/targets',
    operation: 'models.targets.create',
    auth: 'editor',
    params: ModelLibraryModelParams,
    body: CreateModelTargetRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId } = context.input.params as { modelId: string };
      return modelLibraryServices(context.deps).workbench.createTarget(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        context.input.body as CreateModelTargetRequest,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/targets/:targetId/runs',
    operation: 'models.runs.start',
    auth: 'editor',
    params: ModelLibraryTargetParams,
    body: StartModelRunRequest,
    idempotency: true,
    successStatus: 202,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId, targetId } = context.input.params as {
        modelId: string;
        targetId: string;
      };
      return modelLibraryServices(context.deps).workbench.startRun(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        targetId,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/:modelId/targets/:targetId/cancel',
    operation: 'models.targets.cancel',
    auth: 'editor',
    params: ModelLibraryTargetParams,
    body: ModelLibraryActionRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { modelId, targetId } = context.input.params as {
        modelId: string;
        targetId: string;
      };
      return modelLibraryServices(context.deps).workbench.cancelTarget(
        { requestId: context.request.id, actor: actorOf(session) },
        modelId,
        targetId,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/runs/:runId/continue',
    operation: 'models.runs.continue',
    auth: 'editor',
    params: ModelLibraryRunParams,
    body: ContinueModelRunRequest,
    idempotency: true,
    successStatus: 202,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { runId } = context.input.params as { runId: string };
      await modelLibraryServices(context.deps).workbench.continueRun(
        { requestId: context.request.id, actor: actorOf(session) },
        runId,
        (context.input.body as ContinueModelRunRequest).feedback,
      );
      return { runId, status: 'running' as const };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/runs/:runId/check',
    operation: 'models.runs.check',
    auth: 'editor',
    params: ModelLibraryRunParams,
    body: EmptyRequest,
    idempotency: true,
    successStatus: 202,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { runId } = context.input.params as { runId: string };
      await modelLibraryServices(context.deps).workbench.retryCheck(
        { requestId: context.request.id, actor: actorOf(session) },
        runId,
      );
      return { runId, status: 'running' as const };
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/models/runs/:runId/cancel',
    operation: 'models.runs.cancel',
    auth: 'editor',
    params: ModelLibraryRunParams,
    body: ModelLibraryActionRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { runId } = context.input.params as { runId: string };
      return modelLibraryServices(context.deps).workbench.cancelRun(
        { requestId: context.request.id, actor: actorOf(session) },
        runId,
      );
    },
  });

  // ---------- batch ----------
  defineRoute(app, {
    method: 'POST',
    path: '/model-batches',
    operation: 'models.batches.create',
    auth: 'editor',
    body: CreateModelBatchRequest,
    idempotency: true,
    successStatus: 201,
    handler: async (context) => {
      const session = currentSession(context.session);
      return modelLibraryServices(context.deps).workbench.createBatch(
        { requestId: context.request.id, actor: actorOf(session) },
        context.input.body as CreateModelBatchRequest,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/model-batches/:batchId/targets',
    operation: 'models.batches.addTarget',
    auth: 'editor',
    params: ModelLibraryBatchParams,
    body: AddModelTargetToBatchRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { batchId } = context.input.params as { batchId: string };
      return modelLibraryServices(context.deps).workbench.addTargetToBatch(
        { requestId: context.request.id, actor: actorOf(session) },
        batchId,
        context.input.body as AddModelTargetToBatchRequest,
      );
    },
  });

  defineRoute(app, {
    method: 'POST',
    path: '/model-batches/:batchId/cancel',
    operation: 'models.batches.cancel',
    auth: 'editor',
    params: ModelLibraryBatchParams,
    body: ModelLibraryActionRequest,
    idempotency: true,
    handler: async (context) => {
      const session = currentSession(context.session);
      const { batchId } = context.input.params as { batchId: string };
      return modelLibraryServices(context.deps).workbench.cancelBatch(
        { requestId: context.request.id, actor: actorOf(session) },
        batchId,
      );
    },
  });
}

// 引用类型仅用于文档链接（HttpError 在删除路由的鉴权链路由插件抛出）。
void HttpError;
