/**
 * 物品详情主媒体区的 3D 模型视图（纯展示）。
 *
 * 职责：与静态照片共用同一个 `MediaStage` 固定比例槽时，展示该物品当前的三维外观：
 * - 已绑定模型优先使用绑定版本（`ItemPreview` 按 `item.model` 拉取 IR，失败由错误边界兜住）；
 * - 未绑定且存在推荐候选时，在主媒体槽展示推荐封面并标「推荐 · 未绑定」；这是只读提示，
 *   不会自动绑定，也不提供确认动作；
 * - 未绑定且无推荐时展示参数化默认盒，并明确写「默认外观」而不是「系统占位模型」；
 * - 预览渲染失败给出中性失败态与重试入口，不伪造模型。
 *
 * 边界（不负责什么）：
 * - 不做任何写操作，也不出现任何设置/操作控件（使用推荐、忽略推荐、绑定/更换、颜色、
 *   大小、朝向、回退、生成、保存）——这些全部只在模型管理 Sheet 内（`ModelEditSheet`）；
 * - 不渲染状态摘要与外观值（由详情页模型摘要区承担），不承担照片区（`ItemPhotoGallery`）；
 * - 不计算媒体槽比例/高度：比例与填充由共享 `MediaStage` 承担，本组件只铺满槽位。
 *
 * 依赖方向：components/screens 的领域视觉 Module + components/ItemPreview + components/ui；
 * 不导入 screens，不反向依赖页面。
 */
import { Component, type ReactNode } from "react";
import type { Item } from "../../../data/model";
import type { ModelStatusView } from "../detail-model";
import { ItemPreview } from "../../../components/ItemPreview";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import type { ItemModelController } from "../use-item-model";
import styles from "../../../components/screens/ItemModel.module.css";
import "../model-panel.css";

/**
 * 3D 预览错误边界：只捕获渲染异常，不影响页面其他区域与模型数据。
 *
 * 失败后由父级把 `previewFailed` 置真并展示重试入口；重试时通过 `key` 重新挂载。
 */
export class ModelPreviewBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** 主媒体区 3D 视图（纯展示，组件测试直接渲染）。 */
export function ItemModelMediaView({
  status,
  preview,
  previewFailed,
  previewKey,
  onPreviewError,
  onRetryPreview,
}: {
  /** 服务端模型解析状态；决定状态徽标文案与色调。 */
  status: ModelStatusView;
  /** 已保存模型的物品视图（含持久化覆盖参数，不含编辑草稿）。 */
  preview: Item;
  /** 3D 预览是否已失败。 */
  previewFailed: boolean;
  /** 错误边界重挂 key（重试时递增）。 */
  previewKey: number;
  /** 3D 渲染异常回调。 */
  onPreviewError: () => void;
  /** 重新挂载 3D 预览。 */
  onRetryPreview: () => void;
}) {
  const placeholder = status.key === "none";

  return (
    <div
      className="model-media"
      data-testid="item-model-media"
      data-status={status.key}
      data-placeholder={placeholder ? "1" : "0"}
    >
      <div className={`${styles.panelStage} model-media__stage`} data-testid="item-3d-preview">
        {previewFailed ? (
          <div className={`${styles.panelFailed} model-media__failed`} data-testid="item-3d-failed" role="alert">
            <Icon name="cube" size={26} strokeWidth={1.5} />
            <span>模型加载失败 · 重试</span>
            <Button variant="ghost" size="sm" testId="item-3d-retry" onClick={onRetryPreview}>
              重试
            </Button>
          </div>
        ) : (
          <ModelPreviewBoundary key={previewKey} onError={onPreviewError}>
            <ItemPreview item={preview} fill />
          </ModelPreviewBoundary>
        )}

        {/*
         * 只读状态徽标：告诉用户当前看到的是「推荐候选 / 默认外观 / 已绑定模型」。
         * 这里没有「使用此模型 / 不用推荐」按钮——确认与忽略属于设置，在模型管理 Sheet 内。
         */}
        <span
          className={`${styles.panelStatus} model-media__status`}
          data-tone={status.tone}
          data-testid="item-model-media-status"
        >
          <Icon name="cube" size={12} strokeWidth={2} />
          {status.label}
        </span>

        {placeholder && !previewFailed && (
          <span className={`${styles.panelPlaceholder} model-media__placeholder`} data-testid="item-3d-placeholder">
            默认外观
          </span>
        )}
      </div>
    </div>
  );
}

/** 连接控制器的模型主媒体视图：数据未就绪时不渲染（页面此时也在加载态）。 */
export function ItemModelMedia({ model }: { model: ItemModelController }) {
  if (model.savedPreview === null) return null;
  return (
    <ItemModelMediaView
      status={model.status}
      preview={model.savedPreview}
      previewFailed={model.previewFailed}
      previewKey={model.previewKey}
      onPreviewError={model.reportPreviewError}
      onRetryPreview={model.retryPreview}
    />
  );
}
