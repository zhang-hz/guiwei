/**
 * 客户端模型库破坏性动作确认层（Sheet 表面）。
 *
 * 职责：按待确认动作选择删除/提升/发布/预览确认/取消运行/取消批次的确认表面，并把
 * pending、错误与确认/取消回调透传给共享安全对话框。
 *
 * 边界：不发起写命令、不持有确认状态（页面持有）、不做权限或服务端门禁判定；一次只渲染
 * 一个确认层。
 *
 * 依赖方向：`features/model-library/components/ModelSafetyDialogs` + 共享 `ConfirmDialog`；
 * 禁止依赖页面。
 *
 * 关键不变量：
 * - `pendingConfirm` 为 null 时不渲染任何确认层；
 * - 取消运行/批次的 `testId="model-cancel-dialog"` 与 portal 目标保持稳定；
 * - pending 状态只用于禁用确认与阻止关闭，不改变文案。
 */
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import {
  DeleteModelDialog,
  PreviewConfirmDialog,
  PromoteModelDialog,
  PublishRevisionDialog,
} from "./ModelSafetyDialogs";

/** 待确认的破坏性动作。 */
export type PendingConfirm =
  | { kind: "delete"; modelId: string; modelName: string }
  | { kind: "promote"; modelId: string; modelName: string }
  | { kind: "publish"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "preview-confirm"; modelId: string; version: number; digest: string; modelName: string }
  | { kind: "cancel-run"; runId: string }
  | { kind: "cancel-batch"; batchId: string };

/** 确认层各动作的提交中状态。 */
export interface ModelLibraryConfirmPending {
  readonly remove: boolean;
  readonly promote: boolean;
  readonly publish: boolean;
  readonly previewConfirm: boolean;
  readonly cancelRun: boolean;
  readonly cancelBatch: boolean;
}

/** 确认层属性。 */
export interface ModelLibraryConfirmDialogsProps {
  /** 当前待确认动作；null 表示不渲染。 */
  readonly confirm: PendingConfirm | null;
  /** 页面级动作错误（就地展示在确认层内）。 */
  readonly error: string | null;
  /** 各动作提交中状态。 */
  readonly pending: ModelLibraryConfirmPending;
  /** 取消（页面负责在 pending 时拒绝关闭）。 */
  readonly onCancel: () => void;
  /** 确认执行当前动作。 */
  readonly onConfirm: () => void;
}

/**
 * 渲染模型库确认层。
 *
 * @param props 见 {@link ModelLibraryConfirmDialogsProps}。
 */
export function ModelLibraryConfirmDialogs({
  confirm,
  error,
  pending,
  onCancel,
  onConfirm,
}: ModelLibraryConfirmDialogsProps) {
  if (!confirm) return null;
  if (confirm.kind === "delete") {
    return (
      <DeleteModelDialog
        open
        modelId={confirm.modelId}
        modelName={confirm.modelName}
        pending={pending.remove}
        error={error}
        surface="sheet"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "promote") {
    return (
      <PromoteModelDialog
        open
        modelName={confirm.modelName}
        pending={pending.promote}
        error={error}
        surface="sheet"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "publish") {
    return (
      <PublishRevisionDialog
        open
        modelName={confirm.modelName}
        contentDigest={confirm.digest}
        pending={pending.publish}
        error={error}
        surface="sheet"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  if (confirm.kind === "preview-confirm") {
    return (
      <PreviewConfirmDialog
        open
        modelName={confirm.modelName}
        contentDigest={confirm.digest}
        pending={pending.previewConfirm}
        error={error}
        surface="sheet"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />
    );
  }
  return (
    <ConfirmDialog
      open
      title={confirm.kind === "cancel-run" ? "取消这次生成运行？" : "取消这个批次？"}
      description={
        confirm.kind === "cancel-run"
          ? "取消请求会登记到运行中，内容链在检查点停止；已产生的候选内容不受影响。终态 Run 不可取消。"
          : "批次内未启动的 target 会置为取消；运行中的 target 会请求取消其 Run。"
      }
      confirmLabel={confirm.kind === "cancel-run" ? "取消运行" : "取消批次"}
      tone="danger"
      surface="sheet"
      pending={pending.cancelRun || pending.cancelBatch}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="model-cancel-dialog"
      portalTarget=".app"
    />
  );
}
