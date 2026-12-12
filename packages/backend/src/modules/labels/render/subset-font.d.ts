/**
 * `subset-font` 的最小类型声明（该包未发布 TypeScript 类型）。
 *
 * 职责：只声明渲染器实际使用的能力——按字符集把 TTF/OTF 子集化为 sfnt，返回字体字节；
 * 其余上游能力不在此扩展（避免与运行时不一致的假类型）。
 *
 * 边界：类型声明无运行时代码；升级 subset-font 时必须复核本声明与真实签名一致。
 */
declare module 'subset-font' {
  /** 子集化选项（仅声明本项目使用的字段）。 */
  interface SubsetFontOptions {
    /** 输出格式：`sfnt` 生成静态 TTF/OTF。 */
    readonly targetFormat?: 'sfnt' | 'woff' | 'woff2';
    /** 关闭 hinting（标签小字号渲染更可预测）。 */
    readonly noHinting?: boolean;
    /** 可变字体轴固定值（如 `{ wght: 400 }`）。 */
    readonly variationAxes?: Readonly<Record<string, number>>;
    /** 保留的 name 表 id。 */
    readonly preserveNameIds?: readonly number[];
  }

  /**
   * 把字体按字符集子集化。
   *
   * @param font 源字体字节（TTF/OTF/WOFF/WOFF2）。
   * @param text 需要保留的字符集。
   * @param options 子集化选项。
   * @returns 子集化后的字体字节。
   */
  export default function subsetFont(font: Buffer, text: string, options?: SubsetFontOptions): Promise<Buffer>;
}
