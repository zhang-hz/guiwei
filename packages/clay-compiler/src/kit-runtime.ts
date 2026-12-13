/**
 * Clay Kit 运行时源码解析（编译器唯一来源，无内嵌回退）。
 *
 * 职责：从 `@guiwei/clay-kit` 包解析 `dist/runtime.cjs`（经典脚本；`exports`/`module` 由
 * sandbox-child 预置，运行时声明 `__clayKit/__clayKitVersion/__clayH/__clayFrag/palette/shade/require`），
 * 并校验版本标记与运行契约；缺失或损坏时显式失败。
 *
 * 边界：不内嵌第二套组件实现、不读取环境变量、不执行源码；只返回字符串给沙箱子进程。
 *
 * 依赖方向：只读 `@guiwei/clay-kit` 包产物；不依赖 clay-library/渲染器。
 *
 * 关键不变量：运行时缺失即编译失败（`CLAY_KIT_RUNTIME_MISSING`），绝不回退到编译器内实现；
 * 运行时版本必须等于 `CLAY_KIT_VERSION`。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { CLAY_KIT_VERSION } from '@guiwei/clay-kit';

import { CLAY_CODES } from './errors.js';

/** 包运行时产物必须包含的标记（防止误用 ESM、空文件或旧构建）。 */
const REQUIRED_MARKERS = ['__clayKit', '__clayKitVersion', '__clayH', '__clayFrag', 'CLAY_', 'require'] as const;

/** 运行时解析结果。 */
export interface KitRuntimeResolution {
  readonly source: string;
  readonly kitVersion: string;
  /** 解析到的产物绝对路径（诊断/审计用）。 */
  readonly path: string;
}

/** kit 运行时不可用（编译前置失败）。 */
export class ClayKitRuntimeError extends Error {
  /** 稳定错误码。 */
  public readonly code: typeof CLAY_CODES.kitRuntimeMissing | typeof CLAY_CODES.kitRuntimeInvalid;

  /**
   * @param code 错误码。
   * @param message 可读原因（不含宿主堆栈）。
   */
  public constructor(
    code: typeof CLAY_CODES.kitRuntimeMissing | typeof CLAY_CODES.kitRuntimeInvalid,
    message: string,
  ) {
    super(message);
    this.name = 'ClayKitRuntimeError';
    this.code = code;
  }
}

/** 解析 `@guiwei/clay-kit` 包内运行时产物路径。 */
function resolvePackageRuntimePath(): string {
  const requireFromHere = createRequire(import.meta.url);
  let packageJson: string;
  try {
    packageJson = requireFromHere.resolve('@guiwei/clay-kit/package.json');
  } catch (error: unknown) {
    throw new ClayKitRuntimeError(
      CLAY_CODES.kitRuntimeMissing,
      `无法解析 @guiwei/clay-kit 包：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return join(dirname(packageJson), 'dist', 'runtime.cjs');
}

/**
 * 解析 Clay Kit 运行时源码。
 *
 * @returns 运行时源码、Kit 版本与产物路径。
 * @throws {@link ClayKitRuntimeError} 产物缺失、不可读、版本不匹配或契约标记缺失。
 */
export function resolveKitRuntimeSource(): KitRuntimeResolution {
  const path = resolvePackageRuntimePath();
  let source: string;
  try {
    source = readFileSync(path, 'utf8');
  } catch (error: unknown) {
    throw new ClayKitRuntimeError(
      CLAY_CODES.kitRuntimeMissing,
      `Kit 运行时产物不存在或不可读：${path}（${error instanceof Error ? error.message : String(error)}）；先执行 pnpm --filter @guiwei/clay-kit build`,
    );
  }
  const missing = REQUIRED_MARKERS.filter((marker) => !source.includes(marker));
  if (missing.length > 0) {
    throw new ClayKitRuntimeError(
      CLAY_CODES.kitRuntimeInvalid,
      `Kit 运行时缺少契约标记：${missing.join(', ')}（${path}）`,
    );
  }
  if (!source.includes(CLAY_KIT_VERSION)) {
    throw new ClayKitRuntimeError(
      CLAY_CODES.kitRuntimeInvalid,
      `Kit 运行时版本与 ${CLAY_KIT_VERSION} 不一致（${path}）`,
    );
  }
  return { source, kitVersion: CLAY_KIT_VERSION, path };
}
