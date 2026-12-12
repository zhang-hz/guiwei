/**
 * DEV 预览：标签码读接口的最小夹具（仅开发构建动态引入）。
 *
 * 背景：标签域（`/codes`）在预览数据源里只有 stub，物品/收纳盒详情的「标签」行会
 * 落入通用错误态，导致开发与 E2E 看不到码行结构。本文件只实现 `list`（实体口径列表）
 * 的只读夹具：为指定实体返回一条已生成、未导出、未贴好的标签行，其它实体返回空列表。
 *
 * 边界：
 * - 只读：不实现补发/转移/停用/打印写接口，写入口在预览里仍然不可用（保留真实失败路径）；
 * - 不触网、不写存储，状态为进程内静态值；
 * - 只由 `import.meta.env.DEV` 动态加载的 dev-preview chunk 引入，生产构建不包含。
 *
 * 依赖方向：data/datasource/dev-preview → @guiwei/shared 契约类型；不依赖页面与 feature 组件。
 *
 * 关键不变量：返回形状与共享 `LabelEntityListResponse` 一致；预览实体 id 不是 UUID，
 * 因此这里不做 schema `parse`（HTTP 数据源本身也不在读取层校验），只保证字段齐全。
 * 码串保持 17 位 canonical 形状，便于 CodeChip 等消费方按真实宽度渲染。
 */
import type { CodesQuery, LabelEntityListResponse } from "@guiwei/shared";

import type { ReadResult, ReadOptions } from "../../http/types";

/** 标签码夹具输入：需要挂码的实体。 */
export interface PreviewCodesInput {
  /** 预览收纳盒实体 id（露营装备盒）。 */
  containerEntityId: string;
  /** 预览物品实体 id（露营头灯）。 */
  itemEntityId: string;
}

/** 已生成的标签码串（17 位 canonical 形状）。 */
const PREVIEW_CODE = "GW8K2M4Q7R1T5V9X3";

/** 标签码读接口的预览实现（只实现 `list`，其余方法沿用数据源 stub）。 */
export function createPreviewCodesApi(input: PreviewCodesInput) {
  const row = (
    entityType: "container" | "item",
    entityId: string,
    entityName: string,
    locationShort: string,
  ) => ({
    entityType,
    entityId,
    entityName,
    locationShort,
    code: {
      id: `code-preview-${entityType}`,
      code: PREVIEW_CODE,
      state: "active" as const,
      retiredAt: null,
      retiredReason: null,
    },
    printState: "unprinted" as const,
    contentUpdated: false,
    printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
    entityCreatedAt: "2026-01-01T00:00:00Z",
    entityDeleted: false,
  });

  const knownRows = [
    row("container", input.containerEntityId, "露营装备盒", "次卧 · 次卧衣柜 · 第 1 层"),
    row("item", input.itemEntityId, "露营头灯", "次卧 · 次卧衣柜 · 第 1 层"),
  ];

  /**
   * 实体行：与生产一致——实体总是有一行标签状态（无码时 `printState=noCode`、`code=null`），
   * 因此详情页的「标签与编码」区块不会出现只有标题没有内容的空区块。
   */
  const entityRow = (entityType: "container" | "item", entityId: string) => {
    const known = knownRows.find(
      (entry) => entry.entityType === entityType && entry.entityId === entityId,
    );
    if (known) return known;
    return {
      entityType,
      entityId,
      entityName: entityType === "item" ? "物品" : "收纳盒",
      locationShort: null,
      code: null,
      printState: "noCode" as const,
      contentUpdated: false,
      printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
      entityCreatedAt: "2026-01-01T00:00:00Z",
      entityDeleted: false,
    };
  };

  return {
    /**
     * 实体口径标签行：按实体返回其标签状态行（最多一行）。
     *
     * @param query 实体筛选（entityType/entityId）；缺省时返回全部夹具行。
     * @returns 契约同形的只读结果。
     */
    async list(query?: CodesQuery, _options?: ReadOptions): Promise<ReadResult<LabelEntityListResponse>> {
      const items =
        query?.entityType !== undefined && query.entityId !== undefined
          ? [entityRow(query.entityType, query.entityId)]
          : knownRows;
      return {
        data: { items, nextCursor: null, hasMore: false } as LabelEntityListResponse,
        etag: null,
        notModified: false,
      };
    },
  };
}
