/**
 * 物品编辑提交命令与 409 冲突处理。
 *
 * 权威依据：`05-system-flows.md` §9.1（冲突条两个动作：重新加载 / 保留我的修改（重做））、
 * `frontend.md` §6.4（写请求携带 If-Match，409 由调用方显式恢复）。
 *
 * 约束：
 * - 只做一次重放，不自动合并；重放仍冲突时回到冲突态，交还用户决定；
 * - 冲突信息只消费稳定字段（版本号与本地草稿差异），不猜测修改者；
 * - 本模块是纯命令（无 React），页面用 `useItemEditSave` 包装加载态与提示。
 */
import type { ItemDTO, PatchItemRequest } from "@guiwei/shared";

import type { DataSource } from "../../data/datasource/types";
import { isAppError } from "../../data/http/app-error";

/** 冲突判定的字段名 → 可读标签。 */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  name: "名称",
  description: "描述",
  color: "颜色",
  quantity: "数量",
  dimensionsCm: "尺寸",
  specs: "规格",
  packaging: "包装",
  barcode: "条码",
  brand: "品牌",
  material: "材质",
  attributes: "展示属性",
  status: "状态",
  categoryId: "分类",
  tagIds: "标签",
};

/** 是否 409 版本冲突（网络错误与 5xx 不算）。 */
export function isConflictError(error: unknown): boolean {
  if (!isAppError(error)) return false;
  return error.status === 409 || error.code === "CONFLICT";
}

/** 编辑提交结果：成功 / 冲突（带服务端最新版本）/ 其他失败。 */
export type ItemPatchOutcome =
  | { ok: true; item: ItemDTO }
  | { ok: false; kind: "conflict"; server: ItemDTO }
  | { ok: false; kind: "error"; message: string };

/**
 * 提交一次物品编辑；409 时读取服务端当前版本并作为冲突基底返回。
 *
 * @param dataSource 数据源（只用到 items）。
 * @param itemId 物品 id。
 * @param build 以服务端基线构造 PATCH 内容；重放时传入最新版本，保证以 current 为基底。
 * @param base 构造 PATCH 时已知的基线（首次为页面加载到的物品）。
 * @param version 期望版本（If-Match）。
 */
export async function submitItemPatch(
  dataSource: Pick<DataSource, "items">,
  itemId: string,
  build: (base: ItemDTO) => PatchItemRequest,
  base: ItemDTO,
  version: number,
): Promise<ItemPatchOutcome> {
  try {
    const response = await dataSource.items.patch(itemId, build(base), { ifMatch: version });
    return { ok: true, item: response.data.item };
  } catch (error) {
    if (!isConflictError(error)) {
      return { ok: false, kind: "error", message: describeItemSaveError(error) };
    }
    try {
      const latest = await dataSource.items.get(itemId);
      if (!latest.data) {
        return {
          ok: false,
          kind: "error",
          message: "家人刚修改过这件物品，但没能读取最新版本，请重新加载页面后再试。",
        };
      }
      return { ok: false, kind: "conflict", server: latest.data.item };
    } catch {
      return {
        ok: false,
        kind: "error",
        message: "家人刚修改过这件物品，但没能读取最新版本，请重新加载页面后再试。",
      };
    }
  }
}

/** 冲突条视图：标题 + 事实说明 + 本地将覆盖的字段 + 是否仍可重放。 */
export interface ItemConflictView {
  title: string;
  detail: string;
  changedFields: string[];
  /** 首次冲突允许重放一次；重放后再次冲突为 false，只能重新加载。 */
  replayAllowed: boolean;
}

/**
 * 冲突条文案。
 *
 * @param server 服务端当前物品。
 * @param patch 本地准备重放的修改。
 * @param options 冲突阶段；`replayAttempted=true` 表示重放已经执行过一次且再次冲突。
 */
export function itemConflictView(
  server: ItemDTO,
  patch: PatchItemRequest,
  options: { replayAttempted?: boolean } = {},
): ItemConflictView {
  const changedFields = changedFieldLabels(server, patch);
  if (options.replayAttempted) {
    return {
      title: "家人刚修改过",
      detail: `这件物品又被更新到版本 ${server.version}。保留我的修改只重放一次，请重新加载最新内容后再修改。`,
      changedFields,
      replayAllowed: false,
    };
  }
  return {
    title: "家人刚修改过",
    detail: `这件物品已更新到版本 ${server.version}。重新加载会丢弃你的修改；保留我的修改会以最新版本重放一次。`,
    changedFields,
    replayAllowed: true,
  };
}

/** 本地修改涉及的字段（用于让用户看清会覆盖什么）。 */
export function changedFieldLabels(server: ItemDTO, patch: PatchItemRequest): string[] {
  const changed: string[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (!fieldDiffers(server, key, value)) continue;
    changed.push(FIELD_LABELS[key] ?? key);
  }
  return changed;
}

/** PATCH 字段与服务端当前值的差异判定（只比较本模块会提交的字段）。 */
function fieldDiffers(server: ItemDTO, key: string, value: unknown): boolean {
  switch (key) {
    case "name":
      return server.name !== value;
    case "description":
      return (server.description ?? null) !== (value ?? null);
    case "color":
      return (server.color ?? null) !== (value ?? null);
    case "quantity":
      return server.quantity !== value;
    case "barcode":
      return (server.barcode ?? null) !== (value ?? null);
    case "dimensionsCm": {
      const current = server.dimensionsCm;
      if (value === null || value === undefined) return current !== null;
      if (!current) return true;
      const next = value as { w: number; h: number; d: number };
      return current.w !== next.w || current.h !== next.h || current.d !== next.d;
    }
    case "attributes": {
      const next = (value ?? {}) as Record<string, unknown>;
      return JSON.stringify(server.attributes) !== JSON.stringify(next);
    }
    case "specs": {
      const next = (value ?? []) as { label: string; value: string }[];
      return JSON.stringify(server.specs) !== JSON.stringify(next);
    }
    case "packaging": {
      const current = server.packaging;
      if (value === null || value === undefined) return current !== null;
      return JSON.stringify(current) !== JSON.stringify(value);
    }
    default:
      return true;
  }
}

/** 编辑保存失败的界面文案（只消费稳定状态码）。 */
export function describeItemSaveError(error: unknown): string {
  if (isAppError(error)) {
    if (error.status === 403) return "当前成员没有编辑物品的权限，请联系家庭管理员。";
    if (error.status === 404) return "这件物品已经不存在，返回列表刷新后再试。";
    if (error.status === 422) return error.fieldErrors?.[0]?.message ?? "填写内容没有通过校验，请按提示修改。";
    if (error.status === 429) return "操作太频繁，请稍等片刻再保存。";
    if (error.isNetworkError) return "网络连接失败，填写内容已保留，可以再次保存。";
    return error.title || "保存没有完成，请重试。";
  }
  return "保存没有完成，请重试。";
}
