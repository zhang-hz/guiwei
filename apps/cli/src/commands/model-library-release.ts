/**
 * 模型库发行物 CLI 命令：导出、导入暂存/dry-run/apply 与发行链状态。
 *
 * 命令面（由 `model-library.ts` 分派）：
 * - `model-library export [--out FILE.zip]`：当前系统集 → 统一发行物 ZIP（`release.json` +
 *   `assets/<sha256>.bin` + `SHA256SUMS`）；缺省输出目录下 `model-library-<digest8>.zip`；
 * - `model-library import stage --artifact <ref>`：逐字节校验并把发行物资产暂存到目标环境媒体存储；
 * - `model-library import preview --artifact <ref>`：只读 dry-run，输出新增/更新/移除/冲突与计划摘要；
 * - `model-library import apply --artifact <ref> --plan-digest <d> --yes`：先暂存，再按计划摘要全量应用；
 * - `model-library status`：只读发行链状态（当前 profile、目录版本、当前发行摘要与计数）。
 *
 * 边界：只做参数/文件编排与服务调用；ZIP 编解码与包校验在共享 `release-package.ts`，
 * 发行物格式/摘要/事务/冲突判定在 `@guiwei/backend` 的 release 服务与共享 schema；
 * 不写 SQL、不打印 secrets。导入 `--artifact` 的 ZIP 先经共享包校验再物化临时目录，复用
 * 现有 stage/preview/apply；目录与 `.tar.gz` 为兼容输入保留。
 * 依赖方向：本文件 → `model-library-services.ts`（装配/制品处理）与共享契约。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§11.4；
 * `docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ModelReleaseManifest, packReleasePackage } from '@guiwei/shared';

import type { GlobalOptions } from '../context.js';
import { CliUsageError, writeError, writeLine } from '../output.js';
import {
  assertKnownFlags,
  cliCommandContext,
  optionalFlag,
  readArtifactAsset,
  readExportAssetBytes,
  requireConfirmation,
  requireFlag,
  resolveExportZipPath,
  runAuditedModelLibraryCommand,
  withArtifactDirectory,
  writeReleaseZip,
  type CliModelLibraryServices,
} from './model-library-services.js';

/** 发行物 JSON 文件名（与制品模块一致）。 */
const RELEASE_FILE = 'release.json';

/**
 * 读取并校验发行物文档。
 *
 * @param directory 发行物目录。
 * @returns 发行物。
 * @throws {@link CliUsageError} 文件缺失/非 JSON/结构非法时抛出。
 */
async function readReleaseManifest(directory: string) {
  const raw = await readFile(join(directory, RELEASE_FILE), 'utf8').catch(() => null);
  if (raw === null) {
    throw new CliUsageError(`发行物目录缺少 ${RELEASE_FILE}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new CliUsageError('release.json 不是合法 JSON');
  }
  const result = ModelReleaseManifest.safeParse(parsed);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new CliUsageError(
      `发行物结构非法${first === undefined ? '' : `：${first.path.join('.')} ${first.message}`}`,
    );
  }
  return result.data;
}

/**
 * 逐字节校验并暂存发行物全部资产（幂等；内容寻址）。
 *
 * @param services CLI 模型库服务。
 * @param directory 发行物目录。
 * @param manifest 发行物。
 * @returns 暂存资产数。
 * @throws {@link CliUsageError} 资产缺失/摘要或大小不一致时抛出。
 */
async function stageManifestAssets(
  services: CliModelLibraryServices,
  directory: string,
  manifest: import('@guiwei/shared').ModelReleaseManifest,
): Promise<number> {
  let staged = 0;
  const context = cliCommandContext('cli:model-library:stage');
  for (const asset of manifest.assets) {
    const bytes = await readArtifactAsset(directory, asset.digest);
    if (bytes.length !== asset.sizeBytes) {
      throw new CliUsageError(`资产大小与发行物不一致：${asset.digest}`);
    }
    await services.release.stageAsset(context, {
      sha256Hex: asset.digest.slice('sha256:'.length),
      bytes,
      mime: asset.mime,
    });
    staged += 1;
  }
  return staged;
}

/**
 * 输出导入计划（预演与 apply 失败共用）。
 *
 * @param plan 导入计划视图。
 */
function printPlan(plan: import('@guiwei/shared').ModelReleasePlanView): void {
  writeLine(
    `导入计划：action=${plan.action} manifestDigest=${plan.manifestDigest} runtimeProfile=${plan.runtimeProfile} planDigest=${plan.planDigest} create=${String(plan.create.length)} update=${String(plan.update.length)} remove=${String(plan.remove.length)} conflicts=${String(plan.conflicts.length)}`,
  );
  for (const entry of plan.create) {
    writeLine(`  create modelId=${entry.id} name=${entry.name}`);
  }
  for (const entry of plan.update) {
    writeLine(
      `  update modelId=${entry.id} name=${entry.name} current=${entry.currentRevisionDigest ?? '-'}`,
    );
  }
  for (const entry of plan.remove) {
    writeLine(
      `  remove modelId=${entry.id} name=${entry.name} bindings=${String(entry.bindings ?? 0)}`,
    );
  }
  for (const conflict of plan.conflicts) {
    writeLine(
      `  conflict kind=${conflict.kind} modelId=${conflict.modelId ?? '-'} itemId=${conflict.itemId ?? '-'} detail=${conflict.detail}`,
    );
  }
}

/**
 * `model-library export`：导出当前系统集为统一发行物 ZIP 包。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--out`，必须是 `.zip` 文件路径）。
 * @returns 进程退出码。
 */
export async function runModelLibraryExportCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['out']);
  const out = optionalFlag(flags, 'out');
  return runAuditedModelLibraryCommand(options, 'ops.model_library_export', {}, async (context, services) => {
    const result = await services.release.export(cliCommandContext('cli:model-library:export'));
    const targetPath = resolveExportZipPath(
      context.config.ops.libraryArtifactDir,
      out,
      result.manifestDigest,
    );
    const assets = await readExportAssetBytes(services, result.manifest);
    const zip = await packReleasePackage(result.manifest, assets);
    await writeReleaseZip(targetPath, zip);
    writeLine(
      `导出完成：path=${targetPath} manifestDigest=${result.manifestDigest} runtimeProfile=${result.manifest.runtimeProfile} models=${String(result.manifest.models.length)} assets=${String(assets.size)} bytes=${String(zip.byteLength)}`,
    );
    return 0;
  });
}

/**
 * `model-library import stage`：暂存发行物资产（不写模型库表）。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--artifact`）。
 * @returns 进程退出码。
 */
export async function runModelLibraryImportStageCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['artifact']);
  const artifact = requireFlag(flags, 'artifact');
  return runAuditedModelLibraryCommand(
    options,
    'ops.model_library_import_stage',
    { artifact },
    async (_context, services) =>
      withArtifactDirectory(artifact, async (directory) => {
        const manifest = await readReleaseManifest(directory);
        const staged = await stageManifestAssets(services, directory, manifest);
        writeLine(
          `资产暂存完成：manifestDigest=${manifest.manifestDigest} assets=${String(staged)}`,
        );
        return 0;
      }),
  );
}

/**
 * `model-library import preview`：只读 dry-run 并输出计划。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--artifact`）。
 * @returns 进程退出码：0 无冲突（可应用或 no-op）；1 存在冲突。
 */
export async function runModelLibraryImportPreviewCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['artifact']);
  const artifact = requireFlag(flags, 'artifact');
  return runAuditedModelLibraryCommand(
    options,
    'ops.model_library_import_preview',
    { artifact },
    async (_context, services) =>
      withArtifactDirectory(artifact, async (directory) => {
        const manifest = await readReleaseManifest(directory);
        const plan = await services.release.previewImport(
          cliCommandContext('cli:model-library:preview'),
          manifest,
        );
        printPlan(plan);
        return plan.conflicts.length === 0 ? 0 : 1;
      }),
  );
}

/**
 * `model-library import apply`：暂存资产后按计划摘要全量应用发行物。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（`--artifact`、`--plan-digest`、`--yes`）。
 * @returns 进程退出码。
 */
export async function runModelLibraryImportApplyCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, ['artifact', 'plan-digest', 'yes']);
  const artifact = requireFlag(flags, 'artifact');
  const planDigest = requireFlag(flags, 'plan-digest');
  requireConfirmation(flags, '发行物 import apply');
  return runAuditedModelLibraryCommand(
    options,
    'ops.model_library_import_apply',
    { artifact, planDigest },
    async (_context, services) =>
      withArtifactDirectory(artifact, async (directory) => {
        const manifest = await readReleaseManifest(directory);
        // 资产暂存是内容寻址幂等操作；先暂存可让计划不再因缺资产冲突而无法 apply。
        await stageManifestAssets(services, directory, manifest);
        const context = cliCommandContext('cli:model-library:apply');
        const plan = await services.release.previewImport(context, manifest);
        if (plan.conflicts.length > 0) {
          printPlan(plan);
          writeError('发行物与目标环境存在冲突，整包不应用；请先处置冲突后重新预演');
          return 1;
        }
        if (plan.planDigest !== planDigest) {
          writeError(
            `计划摘要不一致：当前=${plan.planDigest}；请重新运行 import preview 后再 apply`,
          );
          return 1;
        }
        const result = await services.release.applyImport(context, { manifest, planDigest });
        writeLine(
          `导入完成：applied=${String(result.applied)} manifestDigest=${result.manifestDigest}`,
        );
        return 0;
      }),
  );
}

/**
 * `model-library status`：只读发行链状态。
 *
 * @param options 全局选项。
 * @param flags 命令行选项（无）。
 * @returns 进程退出码。
 */
export async function runModelLibraryStatusCommand(
  options: GlobalOptions,
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  assertKnownFlags(flags, []);
  return runAuditedModelLibraryCommand(options, 'ops.model_library_status', {}, async (_context, services) => {
    const status = await services.release.status(cliCommandContext('cli:model-library:status'));
    writeLine(
      `发行链：activeRuntimeProfile=${status.activeRuntimeProfile} catalogVersion=${String(status.catalogVersion)} currentReleaseDigest=${status.currentReleaseDigest ?? '-'} systemModels=${String(status.systemModels)} publishedSystemModels=${String(status.publishedSystemModels)} familyModels=${String(status.familyModels)} updatedAt=${status.updatedAt}`,
    );
    return 0;
  });
}
