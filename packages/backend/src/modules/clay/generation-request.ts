/**
 * Clay 生成请求契约：模式判别、参数归一、可用性/参考文件校验、幂等哈希与 job 载荷类型。
 *
 * 职责：为 `generation-submit.ts`（提交）与 `generation-job.ts`（执行）提供共享的纯函数与类型；
 * 不直连 DB/HTTP/编译器，只接受调用方注入的 `SqlExecutor` 与开关。
 *
 * 权威设计：
 * - `docs/progress/ai-clay-codegen/implementation/02-data-and-api.md` §7.1/§10.1（端点/任务/幂等）；
 * - `implementation/07-backend-and-admin.md` §4.3/§5（instruction|source 判别联合、事务/幂等/单写者）；
 * - `implementation/10-i2-integration-plan.md` §3.1（generation-submit/generation-service 落点）。
 *
 * 与旧实现差异：旧 `models/generation-submit.ts` 的「配方/模板族/AI 文档」路径不再存在；
 * 生成请求固定为 Clay 三模式（create/instruction/source），任务类型 `clay.generate`。
 */
import type { ClayGenerateModelRequest, JobType } from '@guiwei/shared';

import type { SqlExecutor } from '../../db/query.js';
import type { ClayTargetSnapshot } from './authoring/ports.js';
import { clayForbidden, clayValidationFailed } from './errors.js';
import type { ClayScope } from './types.js';

/**
 * `clay.generate` 任务类型字面量。
 *
 * @remarks 共享 `JobType` 枚举未加入 `clay.*` 时以窄化方式提供稳定字面量；DB CHECK 由迁移维护。
 */
export const CLAY_GENERATE_JOB_TYPE = 'clay.generate' as unknown as JobType;

/** 生成模式：新建 / 指令修订。源码模式已随旧管理端退役。 */
export type ClayGenerationMode = 'create' | 'instruction';

/** 生成输入（提交层；路由把 HTTP body 转成该结构）。 */
export interface ClayGenerationInput {
  /** 家庭 id。 */
  readonly familyId: string;
  /** 操作者用户 id。 */
  readonly actorUserId: string;
  /** 操作者成员关系 id（可用性校验）。 */
  readonly memberId: string;
  /** 模式。 */
  readonly mode: ClayGenerationMode;
  /** 修订/源码模式的目标模型 id（create 模式忽略）。 */
  readonly modelId?: string;
  /** 条目 id（修订模式用于审计/透出；create 模式忽略）。 */
  readonly entryId?: string;
  /** 名称（create 必填）。 */
  readonly name?: string;
  /** 分类（create 必填）。 */
  readonly category?: string;
  /** 描述（可空）。 */
  readonly description?: string | null;
  /** 参考照片文件 id（≤4）。 */
  readonly referenceFileIds?: readonly string[];
  /** 形状提示（公开 API 字段 `baseShapeHints`，语义=shapeId）。 */
  readonly shapeHints?: readonly string[];
  /** 自然语言修订要求（instruction 必填）。 */
  readonly instruction?: string;
  /** 完整 Clay 源码（source 必填；≤48KB）。 */
  readonly source?: string;
  /** 基线 revision（instruction/source 必填）。 */
  readonly baseRevision?: number;
  /** 确定性 seed（缺省 1）。 */
  readonly seed?: number;
  /** 编译主色（缺省模型默认色/`#D8C7B2`）。 */
  readonly color?: string;
  /** 目标尺寸 cm（缺省 `[20,20,20]`）。 */
  readonly dimsCm?: readonly [number, number, number];
  /** 请求 id（审计）。 */
  readonly requestId?: string | null;
}

/** 归一后的冻结请求（写入 `runs.input`，执行阶段读取，不再信任 job payload）。 */
export interface ClayGenerationFrozenRequest {
  /** 模式。 */
  readonly mode: ClayGenerationMode;
  /** 作用域：家庭生成或系统库生成（与 Run 的 `scope` 一致）。 */
  readonly scope: ClayScope;
  /** 家庭 id；系统库生成为 null。 */
  readonly familyId: string | null;
  /** 目标模型 id（create 模式执行期由 run.input 携带，job payload 不放）。 */
  readonly modelId: string | null;
  /** 条目 id（可空）。 */
  readonly entryId: string | null;
  /** 生成请求（create 模式为共享 `ClayGenerateModelRequest` 的超集字段）。 */
  readonly request: ClayGenerateModelRequest;
  /** 名称/分类（便于审计；与 request 一致）。 */
  readonly name: string;
  /** 分类。 */
  readonly category: string;
  /** 参考文件 id。 */
  readonly referenceFileIds: readonly string[];
  /** 形状提示。 */
  readonly shapeHints: readonly string[];
  /** 修订指令（instruction 模式）。 */
  readonly instruction: string | null;
  /** 旧源码模式字段（已退役，恒为 null；仅为冻结请求结构兼容保留）。 */
  readonly source: string | null;
  /** 基线 revision（instruction/source 模式）。 */
  readonly baseRevision: number | null;
  /** 编译色。 */
  readonly color: string;
  /** 目标尺寸。 */
  readonly dimsCm: readonly [number, number, number];
  /** seed。 */
  readonly seed: number;
  /** 内容哈希（幂等键输入）。 */
  readonly inputHash: string;
}

/** `clay.generate` job 载荷（只放 ID/摘要，正文在 `runs.input`）。 */
export interface ClayGenerationJobPayload {
  /** 生产 Run id（提交后由 `runs.job_id` 反查；执行阶段可缺省）。 */
  readonly runId?: string;
  /** 模式。 */
  readonly mode: ClayGenerationMode;
  /** 条目 id（可空；修订模式用于审计）。 */
  readonly entryId: string | null;
  /** 内容哈希（审计/幂等核对）。 */
  readonly inputHash: string;
  /** 基线 revision（可空）。 */
  readonly baseRevision: number | null;
}

/** 家庭 AI 可用性行（SQL 结果）。 */
interface FamilyAvailabilityRow {
  readonly settings: unknown;
  readonly ai_enabled: boolean;
}

/**
 * 读取家庭 settings 中的 AI 开关（与旧实现同语义：`settings.ai.enabled === false` 视为关闭）。
 *
 * @param settings `families.settings` JSONB。
 * @returns 是否允许家庭使用 AI。
 */
export function readFamilyAiEnabled(settings: unknown): boolean {
  if (typeof settings !== 'object' || settings === null) {
    return true;
  }
  const ai = (settings as { readonly ai?: unknown }).ai;
  if (typeof ai !== 'object' || ai === null) {
    return true;
  }
  const enabled = (ai as { readonly enabled?: unknown }).enabled;
  return enabled !== false;
}

/**
 * 校验部署/家庭/成员三层 AI 可用性（create/instruction 模式）。
 *
 * @param executor 事务执行器。
 * @param input 家庭与操作者。
 * @param flags 部署级开关。
 * @throws {ClayDomainError} 部署关闭 503 语义 / 家庭关闭 / 成员未授权 / 身份不存在。
 */
export async function assertClayGenerationAvailability(
  executor: SqlExecutor,
  input: Pick<ClayGenerationInput, 'familyId' | 'memberId'>,
  flags: { readonly aiEnabled: boolean; readonly generationEnabled: boolean },
): Promise<void> {
  if (!flags.generationEnabled || !flags.aiEnabled) {
    throw clayForbidden('部署已关闭 AI 或家庭模型生成能力');
  }
  const result = await executor.query<FamilyAvailabilityRow>(
    `SELECT f.settings, m.ai_enabled
       FROM families f
       JOIN family_members m ON m.family_id = f.id AND m.id = $2
      WHERE f.id = $1 AND f.deleted_at IS NULL`,
    [input.familyId, input.memberId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    throw clayForbidden('当前家庭身份不可用');
  }
  if (!readFamilyAiEnabled(row.settings)) {
    throw clayForbidden('家庭已关闭 AI 能力');
  }
  if (!row.ai_enabled) {
    throw clayForbidden('成员未授予 AI 能力，请联系家庭管理员');
  }
}

/** 参考文件行（SQL 结果）。 */
interface ReferenceFileRow {
  readonly id: string;
  readonly kind: string;
}

/**
 * 校验参考文件归属与类型（首版仅照片参考源 `reference_source`）。
 *
 * @remarks 家庭生成只接受本家庭 committed 参考图；系统库生成（`familyId === null`）只接受
 * 系统资产（`files.family_id IS NULL`），不会把家庭图片带进系统内容。两种路径都要求
 * `kind='reference_source'` 且未删除。
 *
 * @param executor 事务执行器。
 * @param familyId 家庭 id；系统作用域为 null。
 * @param fileIds 参考文件 id。
 * @throws {ClayDomainError} 不存在/跨家庭/类型不支持。
 */
export async function assertClayReferenceFiles(
  executor: SqlExecutor,
  familyId: string | null,
  fileIds: readonly string[],
): Promise<void> {
  if (fileIds.length === 0) {
    return;
  }
  const result = await executor.query<ReferenceFileRow>(
    `SELECT id, kind FROM files
      WHERE id = ANY($1::uuid[])
        AND state = 'committed'
        AND deleted_at IS NULL
        AND (
          ($2::uuid IS NOT NULL AND family_id = $2::uuid)
          OR ($2::uuid IS NULL AND family_id IS NULL)
        )`,
    [[...fileIds], familyId],
  );
  if (result.rows.length !== fileIds.length) {
    throw clayValidationFailed(
      familyId === null
        ? '系统参考文件不存在或不是系统资产'
        : '参考文件不存在或不属于当前家庭',
    );
  }
  if (result.rows.some((row) => row.kind !== 'reference_source')) {
    throw clayValidationFailed('首版参考输入仅接受照片参考源');
  }
}

/** 校验并归一生成输入（模式必填字段、长度、颜色/尺寸/seed）。 */
export function normalizeClayGenerationInput(input: ClayGenerationInput): ClayGenerationFrozenRequest {
  const referenceFileIds = [...(input.referenceFileIds ?? [])];
  if (referenceFileIds.length > 4) {
    throw clayValidationFailed('参考照片最多 4 张');
  }
  const shapeHints = [...(input.shapeHints ?? [])];
  if (shapeHints.length > 8) {
    throw clayValidationFailed('形状提示最多 8 个');
  }
  const seed = input.seed ?? 1;
  if (!Number.isInteger(seed) || seed < 0 || seed > 4_294_967_295) {
    throw clayValidationFailed('seed 必须是 0–4294967295 的整数');
  }
  const color = (input.color ?? '#D8C7B2').toLowerCase();
  if (!/^#[0-9a-f]{6}$/u.test(color)) {
    throw clayValidationFailed('color 必须是 #rrggbb');
  }
  const dimsCm = input.dimsCm ?? [20, 20, 20];
  if (
    dimsCm.length !== 3 ||
    dimsCm.some((value) => typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
  ) {
    throw clayValidationFailed('dimsCm 必须是 3 个正数');
  }
  const normalizedDims: readonly [number, number, number] = [dimsCm[0], dimsCm[1], dimsCm[2]];

  if (input.mode === 'create') {
    const name = (input.name ?? '').trim();
    const category = (input.category ?? '').trim();
    if (name.length === 0 || name.length > 80) {
      throw clayValidationFailed('name 必须是 1–80 字符');
    }
    if (category.length === 0 || category.length > 40) {
      throw clayValidationFailed('category 必须是 1–40 字符');
    }
    const description = input.description ?? null;
    if (description !== null && description.length > 8_000) {
      throw clayValidationFailed('description 超过 8000 字符');
    }
    return {
      mode: 'create',
      scope: input.familyId === null ? 'system' : 'family',
      familyId: input.familyId,
      // 内部重试路径与 `?fromJob=` 预填的 create 请求可携带既有 modelId 复用原模型身份；
      // 服务端在提交事务内校验同家庭/未删除/非系统模型。
      modelId: input.modelId?.trim() || null,
      entryId: null,
      request: {
        name,
        category,
        ...(description === null ? {} : { description }),
        referenceFileIds,
        baseShapeHints: shapeHints,
        authoringMode: 'clay',
      },
      name,
      category,
      referenceFileIds,
      shapeHints,
      instruction: null,
      source: null,
      baseRevision: null,
      color,
      dimsCm: normalizedDims,
      seed,
      inputHash: '',
    };
  }

  const modelId = input.modelId?.trim() ?? '';
  if (modelId.length === 0) {
    throw clayValidationFailed('修订模式必须提供 modelId');
  }
  if (input.baseRevision === undefined || !Number.isInteger(input.baseRevision) || input.baseRevision < 1) {
    throw clayValidationFailed('修订模式必须提供 ≥1 的 baseRevision');
  }
  const baseRevision = input.baseRevision;
  if (input.mode === 'instruction') {
    const instruction = (input.instruction ?? '').trim();
    if (instruction.length === 0 || instruction.length > 2000) {
      throw clayValidationFailed('instruction 必须是 1–2000 字符');
    }
    return {
      mode: 'instruction',
      scope: input.familyId === null ? 'system' : 'family',
      familyId: input.familyId,
      modelId,
      entryId: input.entryId ?? null,
      request: {
        name: (input.name ?? '模型修订').trim(),
        category: (input.category ?? 'storage').trim(),
        baseShapeHints: shapeHints,
        referenceFileIds,
        authoringMode: 'clay',
      },
      name: (input.name ?? '模型修订').trim(),
      category: (input.category ?? 'storage').trim(),
      referenceFileIds,
      shapeHints,
      instruction,
      source: null,
      baseRevision,
      color,
      dimsCm: normalizedDims,
      seed,
      inputHash: '',
    };
  }
  throw clayValidationFailed('未知生成模式');
}

/**
 * 校验冻结请求的运行时一致性（执行阶段读取 `runs.input` 后再校验一次，防止旧载荷/篡改）。
 *
 * @param request 冻结请求。
 * @returns 无返回值；不合法时抛 `VALIDATION_FAILED`。
 */
export function assertFrozenRequest(request: ClayGenerationFrozenRequest): void {
  if (request.mode === 'create') {
    if (request.name.length === 0 || request.category.length === 0) {
      throw clayValidationFailed('冻结请求缺少 name/category');
    }
    return;
  }
  if (request.modelId === null || request.modelId.length === 0) {
    throw clayValidationFailed('冻结请求缺少 modelId');
  }
  if (request.baseRevision === null || request.baseRevision < 1) {
    throw clayValidationFailed('冻结请求缺少 baseRevision');
  }
  if (request.mode === 'instruction' && (request.instruction === null || request.instruction.length === 0)) {
    throw clayValidationFailed('冻结请求缺少 instruction');
  }
}

/**
 * 由冻结请求构造目标快照（评价隔离输入）。
 *
 * @param frozen 冻结请求。
 * @param extraRequirements 继续修订时追加的用户要求（只追加到显式要求，不修改系统提示）。
 * @returns 目标快照；参考照片/尺寸/颜色与冻结请求一致。
 * @internal
 */
export function createClayTargetSnapshot(
  frozen: ClayGenerationFrozenRequest,
  extraRequirements = '',
): ClayTargetSnapshot {
  const explicitRequirements = [frozen.request.description ?? '', frozen.instruction ?? '', extraRequirements]
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .join('\n');
  return {
    name: frozen.name,
    category: frozen.category,
    explicitRequirements,
    referenceFileIds: [...frozen.referenceFileIds],
    dimsCm: [frozen.dimsCm[0], frozen.dimsCm[1], frozen.dimsCm[2]],
    color: frozen.color,
  };
}
