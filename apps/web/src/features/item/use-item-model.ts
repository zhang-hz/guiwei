/**
 * 物品详情的模型能力控制器。
 *
 * 职责：把「模型展示」与「模型编辑」共用的服务端状态收敛到一个 hook（展示/设置分离：
 * 主媒体只读展示已保存状态，所有编辑动作与草稿只供模型管理 Sheet 消费）：
 * - 解析状态（已绑定 / 回退 / 不可用 / 未绑定）与回退目标来自纯函数 `detail-model`；
 * - 推荐候选只在「未绑定 + 在线」时查询，且只作为手动确认的候选，不自动绑定；
 * - 覆盖参数草稿（颜色/大小/朝向）与保存/重置、推荐/绑定/回退/生成动作集中在此，
 *   展示组件（主媒体 3D、模型摘要、模型管理 Sheet）只读取同一份状态；
 * - 页面反馈（成功提示）通过 `onFeedback` 回到详情页统一反馈条，错误留在编辑 Sheet 内。
 *
 * 边界（不负责什么）：
 * - 不渲染任何 DOM；不判断物品是否在回收站（写入口的禁用理由由页面传入的 online/canWrite 决定，
 *   与改造前的模型区保持一致）；
 * - 不承担模型目录选择与 Sheet 外壳（物品绑定端点尚未迁移到新模型库，见文件头部说明）；
 * - 不复制服务端模型解析逻辑：展示用 `previewItemOf(item)` 的持久化覆盖，编辑预览才用草稿。
 *
 * 依赖方向：features/item → data/datasource、platform；不依赖 screens。
 *
 * 关键不变量：
 * - 主媒体展示的是已保存的覆盖参数，编辑 Sheet 内的预览才跟随草稿，关闭 Sheet 不改变已保存外观；
 * - 推荐「使用此模型」必须由用户显式触发；自动绑定永不发生；
 * - 草稿在服务端模型签名变化（绑定/回退/他人修改）时重置，照片等无关字段变化不重置。
 */
import { useEffect, useMemo, useState } from "react";
import type { ItemDTO, ItemHistoryEvent, ModelOverrides } from "@guiwei/shared";
import { normalizeItemColor } from "@guiwei/shared";

import { usePlatformNavigate } from "../../platform/usePlatformNavigate";
import type { Item } from "../../data/model";
import { useBindModelToItemMutation } from "./mutations";
import {
  MODEL_OVERRIDE_COLORS,
  modelOverrideDraft,
  modelOverrideView,
  modelStatusView,
  overridesEqual,
  overridesFromDraft,
  previewItemOf,
  previousModelBinding,
  scaleFromPercent,
  type ModelOverrideDraft,
  type ModelStatusView,
  type PreviousModelBinding,
} from "./detail-model";
import type { ItemFeedback } from "./components/ItemPhotoGallery";

/** 未设置覆盖时的兜底主色；与色板首色一致（见 `MODEL_OVERRIDE_COLORS`）。 */
const FALLBACK_MODEL_COLOR = MODEL_OVERRIDE_COLORS[0] ?? "#7D8F72";

/** 模型摘要的只读事实：来源 + 颜色/大小/朝向（已保存值，不含编辑草稿）。 */
export interface ModelSummaryFacts {
  /** 来源文案：系统模型 / 家庭模型 / 推荐候选 / 默认盒。 */
  source: string;
  /** 颜色值；已知色名归一为 hex，未知值原样保留供展示层回退。 */
  color: string;
  /** 大小百分比。 */
  scalePercent: number;
  /** 朝向角度。 */
  rotationY: number;
}

/** 物品详情模型能力控制器（展示组件与编辑 Sheet 共用）。 */
export interface ItemModelController {
  /** 服务端模型解析状态（文案/色调见 `modelStatusView`）。 */
  status: ModelStatusView;
  /** 当前展示模型是否为「未绑定」的默认外观形态。 */
  placeholder: boolean;
  /** 已保存覆盖参数的只读摘要（主媒体与模型摘要共用）。 */
  facts: ModelSummaryFacts;
  /** 主媒体展示用的物品视图：已保存覆盖参数，不含编辑草稿。 */
  savedPreview: Item | null;
  /** 编辑 Sheet 预览用的物品视图：跟随编辑草稿。 */
  draftPreview: Item | null;
  /** 编辑草稿（颜色/大小/朝向）；主媒体不消费，仅模型管理 Sheet 使用。 */
  draft: ModelOverrideDraft;
  /** 编辑草稿与已保存覆盖参数不一致。 */
  dirty: boolean;
  /** 历史里可回退的上一次绑定；无可回退时为 null。 */
  rollback: PreviousModelBinding | null;
  /** 模型管理 Sheet 是否打开。 */
  manageOpen: boolean;
  /** 绑定/回退写请求进行中。 */
  busy: boolean;
  /** 编辑 Sheet 内展示的失败原因（不进入页面反馈条）。 */
  error: string | null;
  /** 只读/离线时的统一禁用原因；可编辑时为 null。 */
  writeReason: string | null;
  /** 主媒体 3D 预览渲染失败（错误边界或模型 IR 加载失败）。 */
  previewFailed: boolean;
  /** 预览错误边界 key：重试时递增以重新挂载。 */
  previewKey: number;
  /** 打开模型管理 Sheet（只读/离线也可打开查看，控件在 Sheet 内禁用并说明）。 */
  openManage: () => void;
  /** 关闭模型管理 Sheet。 */
  closeManage: () => void;
  /** 改一项覆盖草稿；同时清空上一次错误。 */
  changeDraft: (patch: Partial<ModelOverrideDraft>) => void;
  /** 用已保存值恢复编辑草稿（「恢复原值」）。 */
  resetDraft: () => void;
  /** 保存覆盖草稿（`PATCH /items/:id/model`，If-Match 物品版本）。 */
  saveOverrides: () => void;
  /** 绑定/换绑到可见模型的当前发布 revision（精确内容摘要）。 */
  bindTo: (modelId: string, revisionDigest: string) => void;
  /** 解除模型绑定（不删除物品；历史绑定保留在历史事件中）。 */
  unbind: () => void;
  /** 回退到历史里的上一模型（保留当前覆盖参数）。 */
  rollbackToPrevious: () => void;
  /** 去生成入口创建新模型；只读/离线时给出可读原因而不是静默失败。 */
  generate: () => void;
  /** 3D 预览渲染异常回调（错误边界捕获后调用）。 */
  reportPreviewError: () => void;
  /** 重试 3D 预览。 */
  retryPreview: () => void;
}

/**
 * 连接物品模型数据与写操作。
 *
 * @param options.item 物品 DTO；页面数据到达前为 undefined，此时返回默认状态（不会被渲染）。
 * @param options.historyEvents 物品历史扁平列表，用于推导回退目标。
 * @param options.canWrite 会话是否有编辑权限。
 * @param options.online 当前是否在线；离线时写操作只给原因不提交。
 * @param options.onFeedback 页面级成功反馈（保存/绑定/回退/使用推荐）。
 * @returns 控制器；所有字段见 {@link ItemModelController}。
 */
export function useItemModel({
  item,
  historyEvents,
  canWrite,
  online,
  onFeedback,
}: {
  item: ItemDTO | undefined;
  historyEvents: readonly ItemHistoryEvent[];
  canWrite: boolean;
  online: boolean;
  onFeedback: (feedback: ItemFeedback) => void;
}): ItemModelController {
  const bindModel = useBindModelToItemMutation();
  const navigate = usePlatformNavigate();
  const [draft, setDraft] = useState<ModelOverrideDraft>(() => modelOverrideDraft(item));
  const [error, setError] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);

  const model = item?.model ?? null;
  const status = modelStatusView(model);
  const current = useMemo(() => modelOverrideDraft(item), [item]);
  const dirty = !overridesEqual(overridesFromDraft(draft), overridesFromDraft(current));
  const rollback = useMemo(() => previousModelBinding(historyEvents, model), [historyEvents, model]);

  // 服务端模型/覆盖变化（更换、回退、他人修改后重取）时重置草稿；
  // 用签名而不是对象引用，避免照片等无关写操作触发重取而清掉未保存的滑杆改动。
  const overrideSignature = `${item?.id ?? ""}:${item?.model?.modelId ?? ""}:${item?.model?.revisionDigest ?? ""}:${JSON.stringify(
    item?.model?.overrides ?? {},
  )}:${item?.color ?? ""}`;
  useEffect(() => {
    setDraft(modelOverrideDraft(item));
    // 只跟随服务端模型签名变化，item 的其余字段不重置覆盖草稿。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overrideSignature]);

  // 切到另一件物品时清空预览失败/推荐忽略/错误等展示态，避免上一件物品的失败态串到下一件。
  const itemId = item?.id ?? null;
  useEffect(() => {
    setPreviewFailed(false);
    setPreviewKey(0);
    setError(null);
  }, [itemId]);

  const savedPreview = useMemo(() => (item ? previewItemOf(item) : null), [item]);
  const draftPreview = useMemo(() => {
    if (!item) return null;
    const base = previewItemOf(item);
    return {
      ...base,
      color: draft.primaryColor,
      modelScale: scaleFromPercent(draft.scalePercent),
      rotationY: (draft.rotationY * Math.PI) / 180,
    };
  }, [item, draft]);

  const overrideView = modelOverrideView(model);

  const writeReason = !online
    ? "当前离线，模型修改需要联网"
    : !canWrite
      ? "你是只读成员，不能修改模型"
      : null;

  const facts: ModelSummaryFacts = {
    source: model
      ? `${model.modelName ?? "绑定模型"}${model.scope === "family" ? " · 家庭模型" : model.scope === "system" ? " · 系统模型" : ""}`
      : "默认盒",
    color:
      normalizeItemColor(overrideView.primaryColor) ??
      overrideView.primaryColor ??
      normalizeItemColor(item?.color) ??
      (item?.color?.trim() || FALLBACK_MODEL_COLOR),
    scalePercent: overrideView.scalePercent,
    rotationY: overrideView.rotationY,
  };

  /** 写操作统一入口：离线/只读时先把原因写到页面反馈条并拒绝提交。 */
  const guardWrite = (): boolean => {
    if (writeReason === null) return true;
    onFeedback({ tone: "notice", text: writeReason });
    return false;
  };

  /** 提交覆盖参数或绑定补丁的统一写操作。 */
  const submitPatch = (
    patch: { modelId: string | null; revisionDigest: string | null; overrides?: ModelOverrides },
    successMessage: string,
    failureMessage: string,
    onDone?: () => void,
  ) => {
    if (!item) return;
    setError(null);
    bindModel.mutate(
      { itemId: item.id, itemVersion: item.version, patch },
      {
        onSuccess: () => {
          onFeedback({ tone: "notice", text: successMessage });
          onDone?.();
        },
        onError: (failure) => {
          // 失败原因同时留在 Sheet 内与页面反馈条：Sheet 可能因数据刷新被关闭，
          // 页面反馈条保证用户仍能看到失败原因。
          const message = failure.title || failureMessage;
          setError(message);
          onFeedback({ tone: "error", text: message });
        },
      },
    );
  };

  const saveOverrides = () => {
    if (!item?.model) return;
    if (!guardWrite()) return;
    submitPatch(
      {
        modelId: item.model.modelId,
        revisionDigest: item.model.revisionDigest,
        overrides: overridesFromDraft(draft),
      },
      "模型设置已保存",
      "模型设置没有保存，请重试",
      () => setManageOpen(false),
    );
  };

  const bindTo = (modelId: string, revisionDigest: string) => {
    if (!guardWrite()) return;
    submitPatch(
      { modelId, revisionDigest, overrides: item?.model?.overrides ?? undefined },
      "已绑定模型；物品使用该精确内容",
      "绑定没有完成，请重试",
    );
  };

  const unbind = () => {
    if (!item?.model) return;
    if (!guardWrite()) return;
    submitPatch(
      { modelId: null, revisionDigest: null, overrides: item.model.overrides },
      "已解除模型绑定",
      "解除绑定没有完成，请重试",
    );
  };

  const rollbackToPrevious = () => {
    if (!rollback) return;
    if (!guardWrite()) return;
    submitPatch(
      {
        modelId: rollback.modelId,
        revisionDigest: rollback.revisionDigest,
        overrides: item?.model?.overrides ?? undefined,
      },
      "已回退到上一模型",
      "回退没有完成，请重试",
    );
  };

  const generate = () => {
    if (!guardWrite()) return;
    navigate(item === undefined ? "/import" : `/import?item=${encodeURIComponent(item.id)}`);
  };

  return {
    status,
    placeholder: status.key === "none",
    facts,
    draft,
    savedPreview,
    draftPreview,
    dirty,
    rollback,
    manageOpen,
    busy: bindModel.isPending,
    error,
    writeReason,
    previewFailed,
    previewKey,
    openManage: () => setManageOpen(true),
    closeManage: () => setManageOpen(false),
    changeDraft: (patch) => {
      setDraft((previousDraft) => ({ ...previousDraft, ...patch }));
      setError(null);
    },
    resetDraft: () => {
      setDraft(current);
      setError(null);
    },
    saveOverrides,
    bindTo,
    unbind,
    rollbackToPrevious,
    generate,
    reportPreviewError: () => setPreviewFailed(true),
    retryPreview: () => {
      setPreviewFailed(false);
      setPreviewKey((value) => value + 1);
    },
  };
}
