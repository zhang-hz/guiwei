import { createHash } from 'node:crypto';

/**
 * 种子数据稳定 ID 生成。
 *
 * 职责：为系统种子行生成跨环境、跨执行稳定的标识，供 TypeScript 种子写入与 SQL 渲染
 * 共用；不导出到包入口，避免把部署内部契约扩大成公开 API。
 *
 * 边界：只做纯哈希与格式化；不访问数据库、不读取环境、不写文件。
 *
 * 依赖方向：只依赖 Node 内置 `crypto`；`system-data.ts` 与 `sql.ts` 依赖本模块。
 *
 * 关键不变量：同一输入永远得到同一输出；输出为 UUID 形状的 8-4-4-4-12 十六进制字符串。
 */

/**
 * 由商品 ID 与条码生成稳定的条码行 ID（UUID 形状）。
 *
 * @param productId 商品 UUID。
 * @param barcode 8–14 位数字条码。
 * @returns 8-4-4-4-12 十六进制形状的 UUID 字符串。
 */
export function deterministicBarcodeId(productId: string, barcode: string): string {
  return createHash('sha256')
    .update(`${productId}:${barcode}`, 'utf8')
    .digest('hex')
    .slice(0, 32)
    .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
}
