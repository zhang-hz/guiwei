/**
 * 模型库 CLI 命令组分派：`model-library`（别名 `library`）的 export/import/status/profile 子命令。
 *
 * 命令面：
 * - `export [--out DIR]`；
 * - `import stage|preview|apply ...`；
 * - `status`；
 * - `profile preflight|cutover ...`。
 *
 * 边界：只做子命令分派与位置参数校验；具体命令实现在 `model-library-release.ts` /
 * `model-library-profile.ts`，不在此处复制业务逻辑。
 * 依赖方向：本文件 → 两个命令文件与 CLI output；不依赖 HTTP/Worker。
 *
 * 权威文档：`docs/architecture/implementation/model-library.md` §7、§8、§11.4；
 * `docs/architecture/implementation/backend.md` §10.4（离线运维 CLI）。
 */
import type { GlobalOptions } from '../context.js';
import { CliUsageError } from '../output.js';
import {
  runModelLibraryProfileCutoverCommand,
  runModelLibraryProfilePreflightCommand,
} from './model-library-profile.js';
import {
  runModelLibraryExportCommand,
  runModelLibraryImportApplyCommand,
  runModelLibraryImportPreviewCommand,
  runModelLibraryImportStageCommand,
  runModelLibraryStatusCommand,
} from './model-library-release.js';

/**
 * 分派模型库命令组。
 *
 * @param options 全局选项。
 * @param positional 位置参数（`[export|import|status|profile, ...]`）。
 * @param flags 命令行选项。
 * @returns 进程退出码。
 * @throws {@link CliUsageError} 子命令或位置参数不合法时抛出。
 */
export async function runModelLibraryGroup(
  options: GlobalOptions,
  positional: readonly string[],
  flags: Readonly<Record<string, string>>,
): Promise<number> {
  const action = positional[0];
  if (action === undefined) {
    throw new CliUsageError('model-library 缺少子命令：export|import|status|profile');
  }
  if (action === 'export') {
    requireNoExtra(positional, 1, 'export');
    return runModelLibraryExportCommand(options, flags);
  }
  if (action === 'status') {
    requireNoExtra(positional, 1, 'status');
    return runModelLibraryStatusCommand(options, flags);
  }
  if (action === 'import') {
    const sub = positional[1];
    if (sub === 'stage') {
      requireNoExtra(positional, 2, 'import stage');
      return runModelLibraryImportStageCommand(options, flags);
    }
    if (sub === 'preview') {
      requireNoExtra(positional, 2, 'import preview');
      return runModelLibraryImportPreviewCommand(options, flags);
    }
    if (sub === 'apply') {
      requireNoExtra(positional, 2, 'import apply');
      return runModelLibraryImportApplyCommand(options, flags);
    }
    throw new CliUsageError('model-library import 只支持 stage|preview|apply');
  }
  if (action === 'profile') {
    const sub = positional[1];
    if (sub === 'preflight') {
      requireNoExtra(positional, 2, 'profile preflight');
      return runModelLibraryProfilePreflightCommand(options, flags);
    }
    if (sub === 'cutover') {
      requireNoExtra(positional, 2, 'profile cutover');
      return runModelLibraryProfileCutoverCommand(options, flags);
    }
    throw new CliUsageError('model-library profile 只支持 preflight|cutover');
  }
  throw new CliUsageError(`未知 model-library 子命令：${action}`);
}

/**
 * 校验没有多余位置参数。
 *
 * @param positional 位置参数。
 * @param expectedLength 期望长度。
 * @param command 命令描述（错误文案使用）。
 * @throws {@link CliUsageError} 存在多余位置参数时抛出。
 */
function requireNoExtra(
  positional: readonly string[],
  expectedLength: number,
  command: string,
): void {
  if (positional.length > expectedLength) {
    throw new CliUsageError(`${command} 不接受位置参数「${positional[expectedLength] ?? ''}」`);
  }
}
