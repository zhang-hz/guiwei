/**
 * 柜子定义表单的纯数据类型。
 *
 * 单独成文件的原因：结构编辑器（`CabinetLayoutDesigner`）与创建/编辑模型互相引用类型，
 * 把类型放在无运行时依赖的模块里可避免循环依赖，也便于测试直接构造表单。
 */
import type { CabinetMaterial, CabinetTemplate, CellKind } from "@guiwei/shared";

/** 柜体饰面取值。 */
export type CabinetDefinitionMaterial = CabinetMaterial["carcass"];

/** 柜子模板 id（共享枚举，不使用本地模板字面量）。 */
export type CabinetDefinitionTemplateId = CabinetTemplate;

/** 结构层配置：kind/slots/heightRatio 与共享结构行一一对应。 */
export interface DefinitionRow {
  /** 既有的行 id（编辑时保留，保证 cellKey 不漂移）；新建时为空，由生成器补。 */
  id?: string;
  kind: CellKind;
  /** 该行横向格位数（1–4；挂衣固定 1）。 */
  slots: number;
  /** 该行在本分区内的高度占比（分区内之和 = 1）。 */
  heightRatio: number;
  /** 该行格位的容量覆盖（件位，1–20）；缺省按格位类型取默认值，只展示。 */
  capacity?: number;
}

/** 结构分区配置：左右分区可有独立层，故宽度与行集合都在分区上。 */
export interface DefinitionSection {
  id: string;
  /** 该分区在柜体宽度中的占比（所有分区之和 = 1）。 */
  widthRatio: number;
  rows: DefinitionRow[];
}

/** 柜子定义表单状态（页面唯一可编辑状态）。 */
export interface CabinetDefinitionState {
  templateId: CabinetTemplate;
  name: string;
  roomId: string;
  /** 宽/高/深，单位 cm；只表示柜体尺寸，不表示容量。 */
  width: number;
  height: number;
  depth: number;
  doors: "none" | "hinged" | "sliding";
  material: CabinetDefinitionMaterial;
  /** 结构生成器版本；编辑时沿用原值，新建为 1。 */
  generatorVersion: number;
  sections: DefinitionSection[];
}

/** 模板选择卡数据（视觉与默认值，不是服务端 DTO）。 */
export interface CabinetDefinitionTemplate {
  id: CabinetTemplate;
  name: string;
  caption: string;
  glyph: "wardrobe" | "drawer" | "kitchen" | "bookshelf" | "shoe";
}
