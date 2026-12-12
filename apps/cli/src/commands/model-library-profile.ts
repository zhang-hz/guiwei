/**
 * 模型库 RuntimeProfile CLI 命令：preflight 与原子 cutover。
 *
 * 命令面（由 `model-library.ts` 分派）：
 * - `model-library profile preflight --target-profile <p>`：只读输出映射、缺口、绑定数与计划摘要；
 * - `model-library profile cutover --target-profile <p> --plan-digest <d> --yes`：重新 preflight 校验
 *   计划摘要一致后原子切换（全成/全败），`applied=false` 表示目标值等于当前值（no-op）。
 *
 * 边界：只做参数编排与服务调用；映射选择、缺口判定与事务在 `@guiwei/backend` 的 profile 服务；
 * 不提供回退、兼容矩阵或迁移记录。
 * 依赖方向：本文件 → `model-library-services.ts` 与共享契约。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §8、§11.4。
 */
import type { ModelProfilePlanView } from '@guiwei/shared';

import type { GlobalOptions } from '../context.js';
import { writeError, writeLine } from '../output.js';
import {
  assertKnownFlags,
  cliCommandContext,
  requireConfirmation,
  requireFlag,
  runAuditedModelLibraryCommand,
} from './model-library-services.js';

/**
 * 输出 Profile 计划（preflight 与 cutover 失败共用）。
 *
 * @param plan 升级计划视图。
 */
function printProfilePlan(plan: ModelProfilePlanView): void {
  writeLine(
    `Profile 计划：activeProfile=${plan.activeProfile} targetProfile=${plan.targetProfile} canApply=${String(plan.canApply)} bindingCount=${String(plan.bindingCount)} mappings=${String(plan.revisionMappings.length)} gaps=${String(plan.gaps.length)} planDigest=${plan.planDigest}`,
  );
  for (const mapping of plan.revisionMappings) {
    writeLine(
      `  mapping modelId=${mapping.modelId} from=${mapping.fromDigest} to=${mapping.toDigest}`,
    );
  }
  for (const gap of plan.gaps) {
    writeLine(
      `  gap kind=${gap.kind} modelId=${gap.modelId ?? '-'} from=${gap.fromDigest ?? '-'} itemId=${gap.itemId ?? '-'} detail=${gap.detail}`,
    );
  }
}

/**
 * `model-library profile preflight`：只读输出升级计划。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--target-profile`）。
 * @returns 进程退出码：0 无缺口；1 存在缺口。
 */
export async function runModelLibraryProfilePreflightCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['target-profile']);
  const targetProfile = requireFlag(flags, 'target-profile');
  return runAuditedModelLibraryCommand(
    options,
    'ops.model_library_profile_preflight',
    { targetProfile },
    async (_context, services) => {
      const plan = await services.profile.preflight(
        cliCommandContext('cli:model-library:profile-preflight'),
        targetProfile,
      );
      printProfilePlan(plan);
      return plan.canApply ? 0 : 1;
    },
  );
}

/**
 * `model-library profile cutover`：携带计划摘要原子切换 RuntimeProfile。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--target-profile`、`--plan-digest`、`--yes`）。
 * @returns 进程退出码。
 */
export async function runModelLibraryProfileCutoverCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['target-profile', 'plan-digest', 'yes']);
  const targetProfile = requireFlag(flags, 'target-profile');
  const planDigest = requireFlag(flags, 'plan-digest');
  requireConfirmation(flags, 'RuntimeProfile cutover');
  return runAuditedModelLibraryCommand(
    options,
    'ops.model_library_profile_cutover',
    { targetProfile, planDigest },
    async (_context, services) => {
      const context = cliCommandContext('cli:model-library:profile-cutover');
      const plan = await services.profile.preflight(context, targetProfile);
      if (!plan.canApply) {
        printProfilePlan(plan);
        writeError('RuntimeProfile 升级存在缺口，补齐内容后重新 preflight');
        return 1;
      }
      if (plan.planDigest !== planDigest) {
        writeError(
          `Profile 计划摘要不一致：当前=${plan.planDigest}；请重新运行 profile preflight 后再 cutover`,
        );
        return 1;
      }
      const result = await services.profile.cutover(context, {
        targetProfile,
        planDigest,
        revisionMappings: plan.revisionMappings,
      });
      writeLine(
        `Profile 切换完成：applied=${String(result.applied)} activeProfile=${result.activeProfile} migratedBindings=${String(result.migratedBindings)}`,
      );
      return 0;
    },
  );
}
