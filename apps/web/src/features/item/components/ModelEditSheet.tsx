/**
 * 模型管理 Sheet：物品模型的所有编辑能力集中在这里。
 *
 * 职责（与详情页的展示/编辑分离约定一致）：
 * - 状态：展示服务端解析状态（未绑定 / 精确可用 / 不可用原因）；
 * - 绑定与更换：内嵌可见模型目录选择器，显式确认后绑定模型当前发布 revision；可解除绑定；
 * - 外观编辑：颜色色板 + 大小/朝向滑杆 + 恢复原值 + 保存（已有模型时）；
 * - 回退：重放历史里上一次模型绑定（精确 revision 摘要，保留当前覆盖参数）；
 * - 生成：去生成入口创建新模型（完成后在模型库预览确认时同事务绑定）。
 *
 * 边界（不负责什么）：
 * - 不做写操作编排：全部动作由 `useItemModel` 控制器提供；
 * - 不渲染详情页主媒体；预览只用于让编辑结果可见（与主媒体使用同一 `ItemPreview`）；
 * - 不承担「展示态摘要」与「模型入口」，那些属于详情页管理区的模型摘要卡片。
 *
 * 依赖方向：components/layout（Sheet/ActionBar）、components/ui、components/ItemPreview；
 * 不导入 screens，不直接调用数据层。
 */
import type { ItemDTO } from "@guiwei/shared";

import { useEffect, useState } from "react";

import { Sheet } from "../../../components/layout/Sheet";
import { ActionBar } from "../../../components/layout/ActionBar";
import { Slider } from "../../../components/Overlays";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { ItemPreview } from "../../../components/ItemPreview";
import {
  MODEL_OVERRIDE_COLORS,
  MODEL_ROTATION_DEG,
  MODEL_SCALE_PERCENT,
  type ModelOverrideDraft,
  type ModelStatusView,
} from "../detail-model";
import type { Item } from "../../../data/model";
import type { ItemModelController } from "../use-item-model";
import { ModelPreviewBoundary } from "./ItemModelMedia";
import { ModelBindingPanel } from "./ModelBindingSheet";
import styles from "../../../components/screens/ItemModel.module.css";
import "../model-panel.css";

/** Sheet 内编辑表单（纯展示，组件测试直接渲染）。 */
export function ModelEditSheetBody({
  item,
  status,
  draft,
  dirty,
  busy,
  error,
  writeReason,
  preview,
  previewFailed,
  previewKey,
  onDraftChange,
  onGenerate,
  onOpenPicker,
  onUnbind,
  onPreviewError,
  onRetryPreview,
}: {
  item: ItemDTO;
  status: ModelStatusView;
  draft: ModelOverrideDraft;
  dirty: boolean;
  busy: boolean;
  error: string | null;
  writeReason: string | null;
  /** 草稿外观预览；无模型时是默认盒/占位外观。 */
  preview: Item | null;
  previewFailed: boolean;
  previewKey: number;
  onDraftChange: (patch: Partial<ModelOverrideDraft>) => void;
  onGenerate: () => void;
  onOpenPicker: () => void;
  onUnbind: () => void;
  onPreviewError: () => void;
  onRetryPreview: () => void;
}) {
  const hasModel = item.model !== null;
  const changeDraft = (patch: Partial<ModelOverrideDraft>) => onDraftChange(patch);

  return (
    <div className="model-edit" data-testid="item-model-edit" data-status={status.key}>
      {preview && (
        <div className={`${styles.panelStage} model-edit__stage`} data-testid="model-edit-preview">
          {previewFailed ? (
            <div className={`${styles.panelFailed} model-edit__failed`} data-testid="model-edit-preview-failed" role="alert">
              <Icon name="cube" size={26} strokeWidth={1.5} />
              <span>模型加载失败</span>
              <Button variant="ghost" size="sm" testId="model-edit-preview-retry" onClick={onRetryPreview}>
                重试
              </Button>
            </div>
          ) : (
            <ModelPreviewBoundary key={previewKey} onError={onPreviewError}>
              <ItemPreview item={preview} fill />
            </ModelPreviewBoundary>
          )}
          <span
            className={`${styles.panelStatus} model-edit__status`}
            data-tone={status.tone}
            data-testid="model-edit-status"
          >
            <Icon name="cube" size={12} strokeWidth={2} />
            {status.label}
          </span>
        </div>
      )}

      <p className={`${styles.panelNote} model-edit__note`} data-testid="model-edit-note">
        {status.note}
      </p>

      <div className="model-edit__actions">
        <Button
          variant="ghost"
          size="sm"
          icon="cube"
          testId="item-model-change"
          disabled={busy || writeReason !== null}
          title={writeReason ?? undefined}
          onClick={onOpenPicker}
        >
          {hasModel ? "更换模型" : "绑定模型"}
        </Button>
        {hasModel && (
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            testId="item-model-unbind-action"
            disabled={busy || writeReason !== null}
            title={writeReason ?? undefined}
            onClick={onUnbind}
          >
            解除绑定
          </Button>
        )}
        {!hasModel && (
          <Button
            variant="ghost"
            size="sm"
            icon="sparkle"
            testId="item-model-generate"
            disabled={busy || writeReason !== null}
            title={writeReason ?? undefined}
            onClick={onGenerate}
          >
            生成新模型
          </Button>
        )}
      </div>

      {hasModel ? (
        <div className={`${styles.panelControls} model-edit__controls`} data-testid="item-model-controls">
          <div className={styles.panelLabel}>颜色</div>
          <div className={`${styles.panelSwatches} model-edit__swatches`}>
            {MODEL_OVERRIDE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                className="model-swatch"
                style={{ background: color }}
                aria-label={`模型颜色 ${color}`}
                aria-pressed={draft.primaryColor.toLowerCase() === color.toLowerCase()}
                data-testid={`item-model-color-${color.replace("#", "").toLowerCase()}`}
                disabled={busy || writeReason !== null}
                onClick={() => changeDraft({ primaryColor: color })}
              />
            ))}
          </div>

          <div className={`${styles.panelDivider} model-edit__divider`} />
          <div className="model-edit__row">
            <span className={styles.panelLabel}>大小</span>
            <Slider
              value={draft.scalePercent}
              min={MODEL_SCALE_PERCENT.min}
              max={MODEL_SCALE_PERCENT.max}
              step={MODEL_SCALE_PERCENT.step}
              onChange={(value) => changeDraft({ scalePercent: value })}
              ariaLabel="模型大小"
              testId="item-model-scale"
            />
            <span className={`${styles.panelValue} model-edit__value`} data-testid="item-model-scale-value">
              {draft.scalePercent}%
            </span>
          </div>
          <div className="model-edit__row">
            <span className={styles.panelLabel}>朝向</span>
            <Slider
              value={draft.rotationY}
              min={MODEL_ROTATION_DEG.min}
              max={MODEL_ROTATION_DEG.max}
              step={MODEL_ROTATION_DEG.step}
              onChange={(value) => changeDraft({ rotationY: value })}
              ariaLabel="模型朝向"
              testId="item-model-rotation"
            />
            <span className={`${styles.panelValue} model-edit__value`} data-testid="item-model-rotation-value">
              {draft.rotationY}°
            </span>
          </div>
          <p className={`${styles.panelReason} model-edit__reason`} data-testid="item-model-save-hint">
            {dirty ? "有未保存的模型设置。" : "修改颜色、大小或朝向后点「保存模型设置」。"}
          </p>
        </div>
      ) : (
        <p className={`${styles.panelReason} model-edit__reason`} data-testid="item-model-empty-hint">
          绑定后可调整颜色、大小与朝向。
        </p>
      )}

      {writeReason && (
        <p className={`${styles.panelReason} model-edit__reason`} data-testid="item-model-write-reason">
          {writeReason}
        </p>
      )}
      {error && (
        <p className={`${styles.panelError} model-edit__error`} data-testid="item-model-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** 模型管理 Sheet 的默认视图：未绑定先进入绑定选择器，已绑定先进入设置页。 */
export function modelEditInitialView(hasModel: boolean): "settings" | "binding" {
  return hasModel ? "settings" : "binding";
}

/** 模型管理 Sheet（连接控制器与模型目录选择器）。 */
export function ModelEditSheet({
  open,
  item,
  model,
  online,
  onClose,
}: {
  open: boolean;
  item: ItemDTO;
  model: ItemModelController;
  online: boolean;
  onClose: () => void;
}) {
  const hasModel = item.model !== null;
  /**
   * 未绑定物品打开 Sheet 直接进入模型选择器（用户意图是绑定，不是先看空设置页）；
   * 已绑定物品仍先显示设置/摘要。打开或绑定状态变化时重新对齐默认视图。
   */
  const [view, setView] = useState<"settings" | "binding">(modelEditInitialView(hasModel));
  useEffect(() => {
    if (!open) return;
    setView(modelEditInitialView(hasModel));
  }, [open, item.id, hasModel]);

  const settingsFooter = hasModel ? (
      <ActionBar
        primary={{
          label: "保存模型设置",
          busy: model.busy,
          busyLabel: "保存中…",
          disabled: model.busy || !model.dirty || model.writeReason !== null,
          onClick: model.saveOverrides,
          testId: "item-model-save",
        }}
        secondary={{
          label: "恢复原值",
          disabled: model.busy || !model.dirty,
          onClick: model.resetDraft,
          testId: "item-model-reset",
        }}
        testId="item-model-save-bar"
      />
    ) : undefined;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={
        view === "binding" ? (item.model === null ? "绑定模型" : "更换模型") : "模型管理"
      }
      subtitle={item.name}
      detent="large"
      testId="model-edit-sheet"
      footer={view === "settings" ? settingsFooter : undefined}
    >
      {view === "binding" ? (
        <ModelBindingPanel
          currentModelId={item.model?.modelId ?? null}
          currentRevisionDigest={item.model?.revisionDigest ?? null}
          busy={model.busy}
          online={online}
          error={model.error}
          onClose={() => setView("settings")}
          onBind={(modelId, revisionDigest) => {
            model.bindTo(modelId, revisionDigest);
            setView("settings");
          }}
          onUnbind={() => {
            model.unbind();
            setView("settings");
          }}
        />
      ) : (
      <ModelEditSheetBody
        item={item}
        status={model.status}
        draft={model.draft}
        dirty={model.dirty}
        busy={model.busy}
        error={model.error}
        writeReason={model.writeReason}
        preview={model.draftPreview}
        previewFailed={model.previewFailed}
        previewKey={model.previewKey}
        onDraftChange={model.changeDraft}
        onGenerate={model.generate}
        onOpenPicker={() => setView("binding")}
        onUnbind={model.unbind}
        onPreviewError={model.reportPreviewError}
        onRetryPreview={model.retryPreview}
      />
      )}
    </Sheet>
  );
}
