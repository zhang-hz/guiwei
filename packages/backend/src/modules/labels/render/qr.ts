/**
 * 标签二维码矩阵：url-v1（v6-M、41×41 模块、每边 2 模块静区）的生成与确定性断言。
 *
 * 职责：把载荷编码为固定版本/纠错级别的模块矩阵，供 canvas（逐模块整数矩形）与 PDF
 * （矢量矩形）共用；载荷超限或 QR 几何漂移直接失败，不自动降版/改几何/静默截断。
 *
 * 边界：不画像素、不生成 PNG；载荷的 URL/码形态由 shared `label-payload.ts` 与服务层保证，
 * 本模块只做字节上限与 QR 几何断言。
 * 依赖方向：`qrcode`、`../render-port.js`（错误类型）、`constants.ts`（几何）。
 *
 * 关键不变量：
 * - 唯一 profile：version=6、errorCorrectionLevel='M'、模块数 41、静区 2 模块、单模块 3 dots；
 * - 载荷 UTF-8 字节数 ≤84（生产 URL 49B），超限抛 `LabelRenderError('render')`；
 * - 矩阵按载荷缓存（LRU ≤256），同载荷恒返回同一内容（调用方不得修改返回数组）。
 */
import QRCode from 'qrcode';

import { LabelRenderError } from '../render-port.js';
import { QR_BOX_DOTS, QR_MODULE_DOTS, QR_QUIET_ZONE_DOTS } from './constants.js';

/** url-v1 固定参数。 */
export const QR_PROFILE = Object.freeze({
  /** 固定版本。 */
  version: 6,
  /** 固定纠错级别。 */
  errorCorrectionLevel: 'M' as const,
  /** 版本 6 的模块数（不含静区）。 */
  moduleCount: 41,
  /** 每边静区模块数。 */
  quietZoneModules: 2,
  /** 含静区模块数（41+4）。 */
  totalModules: 45,
  /** 单模块 dots。 */
  moduleDots: QR_MODULE_DOTS,
  /** 含静区盒边长（dots）。 */
  boxDots: QR_BOX_DOTS,
  /** 每边静区 dots。 */
  quietZoneDots: QR_QUIET_ZONE_DOTS,
  /** url-v1 字节上限；v6-M 物理容量更大但载荷上限仍冻结 84 字节。 */
  byteCapacity: 84,
} as const);

/** QR 矩阵结果。 */
export interface LabelQrMatrix {
  /** 固定为 6。 */
  readonly version: number;
  /** 不含静区的模块数（41）。 */
  readonly moduleCount: number;
  /** 行优先矩阵：1=深色模块、0=浅色（长度 = moduleCount²）。 */
  readonly modules: Uint8Array;
  /** 载荷 UTF-8 字节数。 */
  readonly payloadBytes: number;
}

/** 矩阵缓存（载荷 → 矩阵；LRU，容量 256）。 */
const matrixCache = new Map<string, LabelQrMatrix>();
/** 缓存容量上限。 */
const MATRIX_CACHE_LIMIT = 256;

/** 判断文本是否全为可打印 ASCII（QR 字节模式载荷只允许该字符集）。 */
function isPrintableAscii(text: string): boolean {
  return /^[\x20-\x7e]+$/u.test(text);
}

/**
 * 生成固定 profile 的二维码矩阵。
 *
 * @param payload 二维码载荷（`https://{origin}/s/{CODE}`）。
 * @returns 固定 v6-M 矩阵（41×41）与载荷字节数。
 * @throws LabelRenderError('render') 载荷超 84 字节、含非 ASCII 或 QR 几何漂移时抛出。
 */
export function createLabelQrMatrix(payload: string): LabelQrMatrix {
  const cached = matrixCache.get(payload);
  if (cached !== undefined) return cached;
  const payloadBytes = Buffer.byteLength(payload, 'utf8');
  if (payloadBytes > QR_PROFILE.byteCapacity) {
    throw new LabelRenderError(
      'render',
      `二维码载荷超限（${payloadBytes}B > ${QR_PROFILE.byteCapacity}B），请缩短域名`,
    );
  }
  if (!isPrintableAscii(payload)) {
    throw new LabelRenderError('render', '二维码载荷必须是可打印 ASCII（url-v1）');
  }
  let qr: QRCode.QRCode;
  try {
    qr = QRCode.create(payload, {
      version: QR_PROFILE.version,
      errorCorrectionLevel: QR_PROFILE.errorCorrectionLevel,
    });
  } catch (error) {
    throw new LabelRenderError(
      'render',
      `二维码生成失败：${error instanceof Error ? error.message : '未知原因'}`,
    );
  }
  if (qr.version !== QR_PROFILE.version || qr.modules.size !== QR_PROFILE.moduleCount) {
    throw new LabelRenderError(
      'render',
      `二维码几何漂移：version=${qr.version} modules=${qr.modules.size}（必须 v6-M/41×41）`,
    );
  }
  const source = qr.modules.data as unknown as ArrayLike<number>;
  const modules = new Uint8Array(QR_PROFILE.moduleCount * QR_PROFILE.moduleCount);
  for (let index = 0; index < modules.length; index += 1) {
    modules[index] = source[index] ? 1 : 0;
  }
  const matrix: LabelQrMatrix = {
    version: qr.version,
    moduleCount: qr.modules.size,
    modules,
    payloadBytes,
  };
  if (matrixCache.size >= MATRIX_CACHE_LIMIT) {
    const oldestKey = matrixCache.keys().next().value;
    if (oldestKey !== undefined) matrixCache.delete(oldestKey);
  }
  matrixCache.set(payload, matrix);
  return matrix;
}

/** 判断指定模块坐标是否为深色（越界视为浅色，供测试/断言使用）。 */
export function isDarkModule(matrix: LabelQrMatrix, column: number, row: number): boolean {
  if (column < 0 || row < 0 || column >= matrix.moduleCount || row >= matrix.moduleCount) return false;
  return matrix.modules[row * matrix.moduleCount + column] === 1;
}

/** 清空矩阵缓存（仅测试用）。 */
export function resetQrMatrixCacheForTests(): void {
  matrixCache.clear();
}
