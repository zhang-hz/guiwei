/**
 * 物品模型绑定写入：新绑定/换绑/解绑的唯一入口（物品域）。
 *
 * 职责：在调用方物品事务内校验绑定的可见性、current/revision 规则与内容可用性，再经模型库
 * 绑定端口写入 `items.model_id/model_revision_digest/model_override`（旧 `model_revision`
 * 过渡期由端口回写迁移桥能解析的序号）。
 *
 * 边界：不写模型库表、不移动模型当前指针、不删除物品；跨家庭/未知模型统一 404，不泄露存在性。
 * 依赖方向：`../clay/model-library/binding-read.js`（模型库只读适配）与本地绑定端口；
 * 禁止依赖 clay 写服务。端口与模型库服务在预览确认路径共用同一写入实现。
 *
 * 关键不变量：
 * - 新换绑只能指向模型当前发布 revision；同一已绑定 revision 的重复提交幂等；
 * - 内容可用性由读取侧显式判定（`resolvedStatus='unavailable'`），写入不隐式回退或替换；
 * - 写入按物品 `version` 做 CAS（If-Match），失败整事务回滚，物品保留原绑定。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §4.8、§7.6、§6.4；
 * `docs/architecture/implementation/model-library.md` §2.3、§11.3。
 */
import type { SqlExecutor } from '../../db/query.js';

import {
  resolveLegacyBindingDigest,
  validateItemModelBinding,
  type ItemModelBindValidation,
} from '../clay/model-library/binding-read.js';
import { ItemDomainError } from './item-core.js';
import { createItemModelBindingPort } from './model-binding-port.js';

/** 进程内无状态绑定端口（写实现见 `model-binding-port.ts`）。 */
const bindingPort = createItemModelBindingPort();

/** 绑定写入输入。 */
export interface BindItemModelInput {
  /** 物品所属家庭（家庭隔离）。 */
  readonly familyId: string;
  /** 物品 id。 */
  readonly itemId: string;
  /** 执行者用户 id（写 `updated_by` 与事件）。 */
  readonly actorUserId: string;
  /** 目标模型 id。 */
  readonly modelId: string;
  /** 目标 revision 内容摘要（`sha256:` + 64 位小写十六进制）。 */
  readonly revisionDigest: string;
  /** 模型实例覆盖参数（缺省保留原值）。 */
  readonly overrides: Readonly<Record<string, unknown>> | null;
  /** 物品当前绑定（旧序号或摘要；用于允许保留已绑定 revision）。 */
  readonly currentBinding: {
    readonly modelRevision: number | null;
    readonly revisionDigest: string | null;
  };
  /** If-Match 期望版本；提供时按物品版本做 CAS。 */
  readonly expectedVersion?: number;
}

/** 解绑输入。 */
export interface ClearItemModelInput {
  /** 物品所属家庭。 */
  readonly familyId: string;
  /** 物品 id。 */
  readonly itemId: string;
  /** 执行者用户 id。 */
  readonly actorUserId: string;
  /** If-Match 期望版本。 */
  readonly expectedVersion: number;
}

/**
 * 解析物品当前绑定的 revision 摘要（旧序号经迁移桥）。
 *
 * @param executor 事务执行器。
 * @param modelId 绑定模型 id。
 * @param binding 当前绑定字段。
 * @returns 内容摘要；无法解析返回 null。
 */
async function currentDigestOf(
  executor: SqlExecutor,
  modelId: string,
  binding: BindItemModelInput['currentBinding'],
): Promise<string | null> {
  if (binding.revisionDigest !== null) {
    return binding.revisionDigest;
  }
  if (binding.modelRevision === null) {
    return null;
  }
  return resolveLegacyBindingDigest(executor, modelId, binding.modelRevision);
}

/**
 * 把校验失败原因映射为物品域稳定错误。
 *
 * @param validation 校验结果。
 * @returns 物品域错误。
 */
function bindValidationError(
  validation: Extract<ItemModelBindValidation, { readonly ok: false }>,
): ItemDomainError {
  if (validation.reason === 'model_missing' || validation.reason === 'revision_missing') {
    return new ItemDomainError('NOT_FOUND', '模型或 revision 不存在或不可见', 404);
  }
  if (validation.reason === 'not_current') {
    return new ItemDomainError(
      'MODEL_VALIDATION_FAILED',
      '只能绑定模型当前发布 revision（或保留已绑定 revision）',
      422,
    );
  }
  return new ItemDomainError('MODEL_VALIDATION_FAILED', '绑定请求不满足模型 revision 规则', 422);
}

/**
 * 在调用方事务内绑定/换绑物品模型。
 *
 * @param executor 物品写事务执行器。
 * @param input 绑定输入（含当前绑定快照）。
 * @throws {@link ItemDomainError} 404 不可见、422 规则/内容不满足。
 * @throws {@link ItemBindingError} 版本 CAS 失败（CONFLICT，`statusCode=409`）。
 */
export async function bindItemModel(
  executor: SqlExecutor,
  input: BindItemModelInput,
): Promise<void> {
  const currentDigest = await currentDigestOf(executor, input.modelId, input.currentBinding);
  const validation = await validateItemModelBinding(executor, {
    familyId: input.familyId,
    modelId: input.modelId,
    revisionDigest: input.revisionDigest,
    currentBindingDigest: currentDigest,
  });
  if (!validation.ok) {
    throw bindValidationError(validation);
  }
  await bindingPort.bind(executor, {
    itemId: input.itemId,
    modelId: input.modelId,
    contentDigest: validation.bindingDigest,
    instance: input.overrides,
    actorId: input.actorUserId,
    familyId: input.familyId,
    ...(input.expectedVersion === undefined ? {} : { expectedVersion: input.expectedVersion }),
  });
}

/**
 * 在调用方事务内清除物品模型绑定（解绑；不删除物品）。
 *
 * @param executor 物品写事务执行器。
 * @param input 解绑输入。
 * @throws {@link ItemBindingError} 物品不存在/跨家庭（404）或版本 CAS 失败（409）。
 */
export async function clearItemModelBinding(
  executor: SqlExecutor,
  input: ClearItemModelInput,
): Promise<void> {
  await bindingPort.clear(executor, {
    itemId: input.itemId,
    familyId: input.familyId,
    actorId: input.actorUserId,
    expectedVersion: input.expectedVersion,
  });
}
