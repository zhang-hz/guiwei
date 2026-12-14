/**
 * 物品详情视图模型：照片图集、3D 预览映射、模型覆盖与解析状态。
 *
 * 职责：把服务端 `ItemDTO` 与历史事件归一为页面可直接渲染的视图值，
 * 全部为纯函数，不依赖 React/网络，便于组件与单测共用。
 *
 * 约束：
 * - 模型覆盖只消费 `item.model.overrides`（primaryColor/scale/rotationY），不复制服务端解析逻辑；
 * - 颜色覆盖经共享色表归一：已知色名转 `#RRGGBB`，未知值保留原文本由渲染层忽略；
 * - `ItemPreview` 的尺寸/朝向来自物品真实尺寸与覆盖参数，缺尺寸时用统一占位尺寸；
 * - 模型绑定身份是精确 revision 摘要，渲染内容由该 revision 的不可变 manifest 提供；
 * - 「回退到上一模型」以历史事件里的上一次 `model_changed` 绑定（modelId + revisionDigest）
 *   作为回退目标，前端重放 `PATCH /items/:id/model`。
 */
import type {
  ItemDTO,
  ItemHistoryEvent,
  ItemModelRef,
  ItemPhoto,
  LocationTreeResponse,
  ModelOverrides,
} from "@guiwei/shared";
import { normalizeItemColor } from "@guiwei/shared";

import type { Item } from "../../data/model";

/** 模型覆盖可选颜色（设计系统「模型区 10 色」）。 */
export const MODEL_OVERRIDE_COLORS: readonly string[] = [
  "#C9805C",
  "#D2A24C",
  "#7D8F72",
  "#6F8199",
  "#9786A8",
  "#C08479",
  "#8C5A3C",
  "#4E4B47",
  "#EFE8DA",
  "#A9B2A0",
];

/** 大小覆盖范围（百分比，契约 `scale` 0.6–1.7）。 */
export const MODEL_SCALE_PERCENT = { min: 60, max: 170, step: 1 } as const;

/** 朝向覆盖范围（度，契约 `rotationY` 0–360）。 */
export const MODEL_ROTATION_DEG = { min: 0, max: 360, step: 5 } as const;

/** 每个物品主图 + 附图合计上限（05 §11.1）。 */
export const ITEM_PHOTO_LIMIT = 10;

/**
 * 统一占位预览尺寸（cm，长/宽/高）。
 *
 * 只在物品没有有效 `dimensionsCm` 时兜底：未绑定模型的 3D 占位外观按库内置 IR 渲染，
 * 不按物品形状推导尺寸。
 */
export const DEFAULT_PREVIEW_SIZE_CM: [number, number, number] = [3.2, 2.0, 2.4];

/** 覆盖参数归一：颜色空串、越界数值一律回落到安全值。 */
export function modelOverrideView(model: ItemModelRef | null): {
  primaryColor: string | null;
  scale: number;
  scalePercent: number;
  rotationY: number;
} {
  const overrides = model?.overrides ?? {};
  const scale = clampNumber(overrides.scale ?? 1, 0.6, 1.7);
  return {
    primaryColor: typeof overrides.primaryColor === "string" && overrides.primaryColor.trim()
      ? overrides.primaryColor.trim()
      : null,
    scale,
    scalePercent: Math.round(scale * 100),
    rotationY: clampNumber(overrides.rotationY ?? 0, 0, 360),
  };
}

/** 把百分比滑杆换算成契约 `scale`（0.6–1.7，保留两位）。 */
export function scaleFromPercent(percent: number): number {
  const clamped = clampNumber(percent, MODEL_SCALE_PERCENT.min, MODEL_SCALE_PERCENT.max);
  return Math.round((clamped / 100) * 100) / 100;
}

/** 把契约 `scale` 换算成百分比滑杆值。 */
export function percentFromScale(scale: number): number {
  return Math.round(clampNumber(scale, 0.6, 1.7) * 100);
}

/** 覆盖参数 → 3D 预览用的物品视图；无模型时也返回可渲染的占位外观。 */
export function previewItemOf(item: ItemDTO): Item {
  const overrides = modelOverrideView(item.model);
  const dims = item.dimensionsCm;
  const size: [number, number, number] =
    dims && dims.w > 0 && dims.h > 0 && dims.d > 0 ? [dims.w, dims.h, dims.d] : [...DEFAULT_PREVIEW_SIZE_CM];
  const color =
    normalizeItemColor(overrides.primaryColor) ??
    overrides.primaryColor ??
    normalizeItemColor(item.color) ??
    (item.color?.trim() || null) ??
    MODEL_OVERRIDE_COLORS[0] ??
    "#7D8F72";
  return {
    id: item.id,
    name: item.name,
    category: item.categoryPath ?? "",
    color,
    size,
    cabinetId: item.cabinetId ?? "",
    roomId: item.roomId ?? "",
    cellKey: item.cellKey ?? "",
    containerId: item.containerId ?? undefined,
    quantity: item.quantity,
    tags: item.tags.map((tag) => tag.name ?? tag.id),
    note: item.description ?? undefined,
    addedAt: item.createdAt,
    lastUsed: item.lastUsedAt ?? "",
    status: "stored",
    modelScale: overrides.scale,
    // 绑定模型（Clay IR 运行面）：内容来自精确 revision manifest；未绑定为 null。
    model:
      item.model === null
        ? null
        : {
            modelId: item.model.modelId,
            revisionDigest: item.model.revisionDigest,
            manifestUrl: item.model.manifestUrl,
            resolvedStatus: item.model.resolvedStatus,
          },
    // 契约覆盖参数是角度，`ItemPreview` 的旋转是弧度。
    rotationY: (overrides.rotationY * Math.PI) / 180,
  };
}

/** 模型解析状态视图：图标、徽标文案与一句解释。 */
export interface ModelStatusView {
  /** 稳定状态键：无模型 / 精确可用 / 不可用。 */
  key: "none" | "exact" | "unavailable";
  label: string;
  note: string;
  tone: "muted" | "accent" | "danger";
}

/** 不可用原因 → 面向用户的一句解释（不暴露内部表名/端点）。 */
const UNAVAILABLE_REASON_TEXT: Readonly<Record<string, string>> = {
  model_missing: "模型已不存在",
  model_hidden: "模型已不可见",
  revision_missing: "绑定的内容版本不存在",
  legacy_revision_unresolved: "旧绑定无法解析到当前内容",
  runtime_profile_mismatch: "内容版本与当前运行环境不一致",
  asset_missing: "内容资产缺失或损坏",
};

/**
 * 模型解析状态文案（`resolvedStatus` 为服务端权威值）。
 *
 * 文案边界：预览始终是精确 revision 内容的渲染，不是旧模型文档；无绑定与不可用两态都
 * 不写「系统占位模型」，只说明「未绑定 / 不可用」+「当前按默认外观显示」，把绑定/生成
 * 入口交给面板按钮。内容摘要只显示短标签（管理面），不当作可读身份。
 */
export function modelStatusView(model: ItemModelRef | null): ModelStatusView {
  if (!model) {
    return {
      key: "none",
      label: "未绑定模型",
      note: "还没有绑定模型。当前按默认外观显示，可以绑定现有模型，或去生成新模型。",
      tone: "muted",
    };
  }
  if (model.resolvedStatus === "unavailable") {
    const reason =
      model.unavailableReason === null
        ? "内容不可用"
        : (UNAVAILABLE_REASON_TEXT[model.unavailableReason] ?? "内容不可用");
    return {
      key: "unavailable",
      label: "模型不可用",
      note: `${reason}（${model.modelName ?? "绑定模型"}）；下方先按默认外观显示。可以更换模型或重新生成。`,
      tone: "danger",
    };
  }
  const shortDigest = (model.revisionDigest ?? "").replace(/^sha256:/u, "").slice(0, 8);
  return {
    key: "exact",
    label: "已绑定模型",
    note: `${model.modelName ?? "绑定模型"}${model.scope === "family" ? " · 家庭模型" : model.scope === "system" ? " · 系统模型" : ""}${
      shortDigest === "" ? "" : ` · 内容 ${shortDigest}`
    }`,
    tone: "accent",
  };
}

/** 历史上一次模型绑定（回退目标）。 */
export interface PreviousModelBinding {
  modelId: string;
  /** 绑定 revision 内容摘要（`sha256:`）。 */
  revisionDigest: string;
  at: string;
}

/**
 * 从物品历史里找上一次模型绑定。
 *
 * 事件按时间倒序返回：跳过与当前绑定相同的记录，第一条不同的 `model_changed` 即回退目标。
 * 历史里没有模型事件（从未更换过）时返回 null，界面据此给出「暂无可回退版本」。
 */
export function previousModelBinding(
  events: readonly ItemHistoryEvent[],
  current: ItemModelRef | null,
): PreviousModelBinding | null {
  for (const event of events) {
    if (event.type !== "model_changed") continue;
    const modelId = typeof event.data["modelId"] === "string" ? event.data["modelId"] : null;
    const revisionDigest =
      typeof event.data["revisionDigest"] === "string" ? event.data["revisionDigest"] : null;
    if (!modelId || revisionDigest === null) continue;
    if (current && current.modelId === modelId && current.revisionDigest === revisionDigest) continue;
    return { modelId, revisionDigest, at: event.at };
  }
  return null;
}

/** 历史分页扁平化（页面只需顺序扫描）。 */
export function flattenHistory(pages: readonly { items: readonly ItemHistoryEvent[] }[] | undefined): ItemHistoryEvent[] {
  return (pages ?? []).flatMap((page) => [...page.items]);
}

/**
 * 物品详情 → 柜体 3D 深链。
 *
 * 参数与找物命中卡一致：`focus` 定位并高亮物品，`cell` 提供格位上下文；
 * 容器内物品的直接格位为空，按位置树容器链补出格位，避免深链只带 focus 时场景无法开盒。
 * 无柜体位置（待归位/仅房间）时返回 null，页面不渲染「在 3D 里看看」入口。
 */
export function itemSceneDeepLink(
  item: Pick<ItemDTO, "id" | "cabinetId" | "cellKey" | "containerId">,
  tree: LocationTreeResponse | undefined,
): string | null {
  if (!item.cabinetId) return null;
  const cellKey = item.cellKey ?? containerCellKey(item.containerId, tree);
  const query = [`focus=${encodeURIComponent(item.id)}`];
  if (cellKey) query.push(`cell=${encodeURIComponent(cellKey)}`);
  return `/cabinets/${encodeURIComponent(item.cabinetId)}?${query.join("&")}`;
}

/** 在位置树中查找容器所在格位（容器内物品的 `cellKey` 为空）。 */
function containerCellKey(containerId: string | null, tree: LocationTreeResponse | undefined): string | null {
  if (!containerId || !tree) return null;
  for (const room of tree.rooms) {
    for (const cabinet of room.cabinets) {
      for (const cell of cabinet.cells) {
        if (cell.containers.some((container) => container.id === containerId)) return cell.key;
      }
    }
  }
  return null;
}

/** 模型覆盖参数编辑态（数值均已归一：颜色为十六进制、大小为百分比、朝向为角度）。 */
export interface ModelOverrideDraft {
  /** 主色十六进制值；始终有值（未设覆盖时回落到物品颜色或色板首色）。 */
  primaryColor: string;
  /** 大小百分比，范围见 {@link MODEL_SCALE_PERCENT}。 */
  scalePercent: number;
  /** 朝向角度，范围见 {@link MODEL_ROTATION_DEG}。 */
  rotationY: number;
}

/**
 * 当前物品的覆盖参数编辑初值。
 *
 * @param item 物品 DTO；页面数据尚未到达时可为 undefined，返回可安全渲染的默认草稿
 *   （默认草稿不会出现在页面上，仅用于保持 React 状态初始化稳定）。
 * @returns 归一后的编辑草稿；未设置的覆盖项回落到物品颜色 / 100% / 0°。
 */
export function modelOverrideDraft(item: ItemDTO | null | undefined): ModelOverrideDraft {
  const view = modelOverrideView(item?.model ?? null);
  // 历史覆盖值可能是颜色名：已知色名先归一为 hex，未知值原样保留由渲染层忽略。
  const overrideColor = normalizeItemColor(view.primaryColor) ?? view.primaryColor;
  const itemColor = normalizeItemColor(item?.color) ?? (item?.color?.trim() || null);
  return {
    primaryColor: overrideColor ?? itemColor ?? MODEL_OVERRIDE_COLORS[0] ?? "#7D8F72",
    scalePercent: view.scalePercent,
    rotationY: view.rotationY,
  };
}

/**
 * 编辑草稿 → `PATCH /items/:id/model` 的覆盖参数。
 *
 * @param draft 编辑草稿（见 {@link ModelOverrideDraft}）。
 * @returns 契约形状的覆盖参数；大小由百分比换算回 0.6–1.7 的比例。
 */
export function overridesFromDraft(draft: ModelOverrideDraft): ModelOverrides {
  return {
    primaryColor: draft.primaryColor,
    scale: scaleFromPercent(draft.scalePercent),
    rotationY: Math.round(draft.rotationY),
  };
}

/** 模型覆盖是否有实际改动（用于「保存模型设置」按钮禁用）。 */
export function overridesEqual(a: ModelOverrides, b: ModelOverrides): boolean {
  return (
    (a.primaryColor ?? null) === (b.primaryColor ?? null) &&
    (a.scale ?? 1) === (b.scale ?? 1) &&
    (a.rotationY ?? 0) === (b.rotationY ?? 0)
  );
}

/** 上下文菜单可执行动作。 */
export interface ItemContextAction {
  id: "edit" | "move" | "inbox" | "favorite" | "view3d" | "restore" | "delete";
  label: string;
  caption: string;
  danger: boolean;
  disabled: boolean;
  /** 禁用原因（可读，不隐藏入口）。 */
  reason: string | null;
}

/**
 * 长按/右键菜单项。
 *
 * 权限/离线/回收站/无柜体位置各自给出禁用原因，入口仍可见；
 * 收藏是成员级动作，viewer 也可用（离线除外）；已删除物品以「恢复」替代「移入回收站」。
 */
export function itemContextActions(input: {
  canWrite: boolean;
  online: boolean;
  deleted: boolean;
  isFavorite: boolean;
  /** 是否有可用于 3D 深链的柜体位置。 */
  hasScene: boolean;
  /** 物品是否已经在待归位（无格位且容器链无落点）。 */
  inbox?: boolean;
}): ItemContextAction[] {
  const writeReason = !input.online
    ? "当前离线，联网后才能修改"
    : !input.canWrite
      ? "你是只读成员，不能修改物品"
      : input.deleted
        ? "物品已在回收站，先恢复后再操作"
        : null;
  const inboxReason = writeReason ?? (input.inbox ? "已经在待归位，无需重复操作" : null);
  const favoriteReason = !input.online
    ? "当前离线，联网后才能修改收藏"
    : input.deleted
      ? "物品已在回收站，先恢复后再操作"
      : null;
  const restoreReason = !input.online
    ? "当前离线，联网后才能恢复"
    : !input.canWrite
      ? "你是只读成员，不能恢复物品"
      : null;
  const sceneReason = input.deleted
    ? "物品已在回收站，先恢复后再查看"
    : !input.hasScene
      ? "这件物品还没有柜体位置"
      : null;
  const disabled = writeReason !== null;
  const actions: ItemContextAction[] = [
    { id: "edit", label: "编辑物品", caption: "名称、描述与展示信息", danger: false, disabled, reason: writeReason },
    {
      id: "move",
      label: input.inbox ? "归位到…" : "移动位置",
      caption: input.inbox ? "选择格位或收纳盒" : "换到格位或收纳盒",
      danger: false,
      disabled,
      reason: writeReason,
    },
    {
      id: "inbox",
      label: "标记待归位",
      caption: "清空位置，稍后再整理",
      danger: false,
      disabled: inboxReason !== null,
      reason: inboxReason,
    },
    {
      id: "favorite",
      label: input.isFavorite ? "取消收藏" : "收藏",
      caption: input.isFavorite ? "从我的收藏移除" : "记到我的收藏",
      danger: false,
      disabled: favoriteReason !== null,
      reason: favoriteReason,
    },
    {
      id: "view3d",
      label: "在 3D 中查看",
      caption: "定位并高亮柜子里的位置",
      danger: false,
      disabled: sceneReason !== null,
      reason: sceneReason,
    },
  ];
  if (input.deleted) {
    actions.push({
      id: "restore",
      label: "从回收站恢复",
      caption: "恢复到物品列表",
      danger: false,
      disabled: restoreReason !== null,
      reason: restoreReason,
    });
  } else {
    actions.push({
      id: "delete",
      label: "移入回收站",
      caption: "30 天内可恢复",
      danger: true,
      disabled,
      reason: writeReason,
    });
  }
  return actions;
}

/** 数值夹取。 */
function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 图集照片排序：主图在前，其余按 sortOrder。 */
export function sortedPhotos(photos: readonly ItemPhoto[]): ItemPhoto[] {
  return [...photos].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });
}

/** 图集照片总数文案。 */
export function photoCountLabel(count: number): string {
  return `${count} / ${ITEM_PHOTO_LIMIT} 张`;
}

/** 是否还能继续添加照片。 */
export function canAddPhoto(photos: readonly unknown[]): boolean {
  return photos.length < ITEM_PHOTO_LIMIT;
}
