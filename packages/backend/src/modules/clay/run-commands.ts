/**
 * 模型 Run 命令与「确认使用 / 目录发布」分离接口。
 *
 * 职责：定义 continue/check/confirm/cancel 的命令校验规则与确认绑定计划；确认计划只产出
 * 物品绑定与评估证据引用，显式标记不发布目录；目录发布使用独立请求与独立事务。
 *
 * 边界：本模块是纯规则与接口预留，不写数据库、不启事务、不调用 Harness；
 * 真实绑定/发布由模型域在后续接线中实现。AI 不能发起任何命令。
 *
 * 依赖方向：只依赖 `ports.ts` 的类型。
 *
 * 权威设计：`docs/architecture/implementation/model-harness.md` §2.3/§7、
 * `docs/architecture/implementation/data-and-api.md` §7。
 */
import { ClayAuthoringError } from './authoring/errors.js';
import type { ClayEvaluationConclusion, ClayEvaluationEvidence } from './authoring/ports.js';

/** 工作区状态（与设计枚举一致）。 */
export type ClayWorkspaceStatus =
  | 'generating'
  | 'checking'
  | 'ready_for_confirmation'
  | 'needs_revision'
  | 'check_incomplete';

/** Run 命令。 */
export type ClayRunCommand = 'continue' | 'check' | 'confirm' | 'cancel';

/** 命令允许的前置工作区状态（continue 也接受用户拒绝预览的待确认态）。 */
export const CLAY_COMMAND_ALLOWED_STATUS: Readonly<Record<ClayRunCommand, readonly ClayWorkspaceStatus[]>> =
  Object.freeze({
    continue: ['needs_revision', 'ready_for_confirmation'],
    // API/批次调度在入队 `clay.review` 前会把工作区推进到 `checking`；Worker 领取时必须接受
    // 这个已迁移状态（版本/Source/Run 门禁仍由本函数其余分支校验），否则 check 任务 100% 冲突。
    check: ['check_incomplete', 'checking'],
    confirm: ['ready_for_confirmation'],
    cancel: ['generating', 'checking', 'ready_for_confirmation', 'needs_revision', 'check_incomplete'],
  });

/** 命令校验输入。 */
export interface ClayRunCommandGuard {
  /** 命令。 */
  readonly command: ClayRunCommand;
  /** 当前工作区状态。 */
  readonly workspaceStatus: ClayWorkspaceStatus;
  /** 期望工作区版本（取消/继续/检查必填）。 */
  readonly expectedWorkspaceVersion: number;
  /** 当前工作区版本。 */
  readonly workspaceVersion: number;
  /** 期望 Source 哈希（取消/继续/检查必填）。 */
  readonly expectedSourceHash: string;
  /** 当前 Source 哈希。 */
  readonly sourceHash: string;
  /** Run 当前状态（queued 视为活动）。 */
  readonly runStatus: 'queued' | 'running' | 'waiting_human' | 'done' | 'failed' | 'canceled';
}

/**
 * 校验命令是否允许（不写库）。
 *
 * @param input 命令与当前状态。
 * @returns 无返回值；非法时抛 {@link ClayAuthoringError}。
 */
export function assertClayRunCommand(input: ClayRunCommandGuard): void {
  if (input.runStatus === 'done' || input.runStatus === 'failed' || input.runStatus === 'canceled') {
    throw new ClayAuthoringError('CONFLICT', 'Run 已终态，不能执行命令', {
      retryable: false,
      details: {
        command: input.command,
        runStatus: input.runStatus,
        currentVersion: input.workspaceVersion,
      },
    });
  }
  if (!CLAY_COMMAND_ALLOWED_STATUS[input.command].includes(input.workspaceStatus)) {
    throw new ClayAuthoringError('CONFLICT', `当前工作区状态不允许 ${input.command}`, {
      retryable: false,
      details: {
        command: input.command,
        workspaceStatus: input.workspaceStatus,
        runStatus: input.runStatus,
        currentVersion: input.workspaceVersion,
      },
    });
  }
  if (input.workspaceVersion !== input.expectedWorkspaceVersion) {
    throw new ClayAuthoringError('CONFLICT', '工作内容版本已过期', {
      retryable: false,
      details: {
        command: input.command,
        expected: input.expectedWorkspaceVersion,
        actual: input.workspaceVersion,
        currentVersion: input.workspaceVersion,
      },
    });
  }
  if (input.sourceHash !== input.expectedSourceHash) {
    throw new ClayAuthoringError('CONFLICT', 'Source 已被更新，页面状态过期', {
      retryable: false,
      details: {
        command: input.command,
        expected: input.expectedSourceHash,
        actual: input.sourceHash,
        currentVersion: input.workspaceVersion,
      },
    });
  }
}

/** 确认绑定请求（用户明确确认后由模型域事务执行）。 */
export interface ClayConfirmationRequest {
  /** 生产 Run id。 */
  readonly runId: string;
  /** 期望工作区版本。 */
  readonly expectedWorkspaceVersion: number;
  /** 期望 Source 哈希。 */
  readonly expectedSourceHash: string;
  /** 候选 revision。 */
  readonly revision: number;
  /** 评价证据（status=ok）。 */
  readonly evaluation: ClayEvaluationEvidence;
  /** 评价结论。 */
  readonly conclusion: ClayEvaluationConclusion;
  /** 物品绑定参数（实例参数不写回 IR）。 */
  readonly binding: {
    readonly itemId: string | null;
    readonly primaryColor: string;
    readonly displayDimsCm: readonly [number, number, number];
    readonly rotationY: number;
  };
}

/** 确认绑定计划（与目录发布分离）。 */
export interface ClayConfirmationPlan {
  /** 计划类别。 */
  readonly kind: 'confirm_usage';
  /** Run id。 */
  readonly runId: string;
  /** 候选 revision。 */
  readonly revision: number;
  /** 评价证据身份。 */
  readonly evidence: ClayEvaluationEvidence;
  /** 物品绑定参数。 */
  readonly binding: ClayConfirmationRequest['binding'];
  /** 明确不触发目录发布。 */
  readonly publishesCatalog: false;
  /** 不要求目录发布作为前置。 */
  readonly requiresPublication: false;
}

/**
 * 生成确认绑定计划（只校验，不写库、不发布）。
 *
 * @param request 确认请求。
 * @returns 确认计划。
 * @throws {@link ClayAuthoringError} 证据不可用/未通过/revision 缺失/身份不一致时抛出。
 */
export function planClayConfirmation(request: ClayConfirmationRequest): ClayConfirmationPlan {
  if (request.evaluation.status !== 'ok' || request.evaluation.unavailableCode !== null) {
    throw new ClayAuthoringError('CONFLICT', '评价证据不可用，不能确认使用', { retryable: false });
  }
  if (request.evaluation.revision !== null && request.evaluation.revision !== request.revision) {
    throw new ClayAuthoringError('CONFLICT', '评价证据与候选 revision 不匹配', {
      retryable: false,
      details: { evidenceRevision: request.evaluation.revision, revision: request.revision },
    });
  }
  if (request.conclusion.decision !== 'approved' || request.conclusion.criticalDefects.length > 0) {
    throw new ClayAuthoringError('CONFLICT', '评价未通过或存在关键缺陷，不能确认使用', {
      retryable: false,
    });
  }
  return {
    kind: 'confirm_usage',
    runId: request.runId,
    revision: request.revision,
    evidence: request.evaluation,
    binding: request.binding,
    publishesCatalog: false,
    requiresPublication: false,
  };
}

/** 目录发布请求（独立命令；不改变物品绑定）。 */
export interface ClayPublicationRequest {
  /** 条目 id。 */
  readonly entryId: string;
  /** 精确 revision。 */
  readonly revision: number;
  /** 发布执行者（用户/管理员）。 */
  readonly actorUserId: string;
}

/** 目录发布计划（不要求确认，也不替代确认）。 */
export interface ClayPublicationPlan {
  /** 计划类别。 */
  readonly kind: 'catalog_publication';
  /** 条目 id。 */
  readonly entryId: string;
  /** 精确 revision。 */
  readonly revision: number;
  /** 明确不改变物品绑定。 */
  readonly changesItemBinding: false;
  /** 明确不推进生成阶段。 */
  readonly advancesRunStage: false;
}

/**
 * 生成目录发布计划（与确认使用完全独立）。
 *
 * @param request 发布请求。
 * @returns 发布计划。
 */
export function planClayPublication(request: ClayPublicationRequest): ClayPublicationPlan {
  return {
    kind: 'catalog_publication',
    entryId: request.entryId,
    revision: request.revision,
    changesItemBinding: false,
    advancesRunStage: false,
  };
}
