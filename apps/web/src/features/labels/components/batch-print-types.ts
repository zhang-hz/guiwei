/**
 * batch-print-types：批量打印面板与其展示子组件共享的状态与产物类型。
 *
 * 职责：定义批量打印面板的忙碌阶段、已准备 PDF 与逐张照片的形状；只包含类型，不含运行时实现。
 * 边界：不持有选择、预检、请求或记录逻辑，不依赖 React、样式模块与数据层。
 * 依赖方向：被 BatchPrintPanel.tsx 与 useBatchPrintPanel.ts 消费；仅引用共享契约的位置模式类型。
 */
import type { LabelLocationPrint } from "@guiwei/shared";

/** 批量打印面板当前互斥的忙碌阶段；null 表示空闲。 */
export type BatchPrintBusy = "preflight" | "pdf" | "photos" | "record" | null;

/** 已准备待分享的多页 PDF（分享与记录共用生成时快照）。 */
export interface PreparedBatchPdf {
  /** 生成的多页 PDF 字节。 */
  blob: Blob;
  /** 下载/分享使用的文件名。 */
  filename: string;
  /** 生成响应中的批量 renderKey；缺失时记录会拒绝伪造成功。 */
  renderKey: string | null;
  /** 生成时的码 id 快照；分享与记录不读取当前选择。 */
  codeIds: string[];
  /** 生成时的模板 id；缺省表示未指定模板。 */
  templateId?: string;
  /** 生成时的位置打印模式；分享与记录必须与字节同源。 */
  locationPrint: LabelLocationPrint;
}

/** 已准备待分享的单张标签照片。 */
export interface PreparedBatchPhoto {
  /** 服务端码 id（用于逐码记录）。 */
  codeId: string;
  /** PNG 字节。 */
  blob: Blob;
  /** 下载/分享使用的文件名。 */
  filename: string;
  /** 单件渲染的 renderKey；缺失时记录使用空串并失败。 */
  renderKey: string | null;
  /** 文件 MIME 类型；空串回退 image/png。 */
  contentType: string;
  /** 生成时的模板 id。 */
  templateId?: string;
  /** 生成时的位置打印模式；分享与记录必须与字节同源。 */
  locationPrint: LabelLocationPrint;
}

/** 批量 PDF 记录载荷：真实下载/分享完成后写入；失败时保留以便只重试记录。 */
export interface BatchPdfRecordPayload {
  /** 记录动作：导出或分享。 */
  action: "exported" | "shared";
  /** 生成响应中的批量 renderKey。 */
  renderKey: string;
  /** 记录对应的码 id 列表。 */
  codeIds: string[];
  /** 生成时的模板 id。 */
  templateId?: string;
  /** 生成时的位置打印模式。 */
  locationPrint: LabelLocationPrint;
}

/** 批量照片记录载荷：逐码 renderKey + 本次批次模板（记录失败可只重试记录）。 */
export interface BatchPhotoRecordPayload {
  /** 逐码记录项。 */
  items: Array<{ codeId: string; renderKey: string }>;
  /** 生成时的模板 id。 */
  templateId?: string;
  /** 生成时的位置打印模式。 */
  locationPrint: LabelLocationPrint;
}
