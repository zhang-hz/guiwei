/**
 * 模型库破坏性动作确认：硬删除（引用守卫）与家庭 → 系统提升。
 *
 * 职责：把删除前置引用清单（绑定数、未终结 target/run）与「提升不可逆」的后果讲清楚，
 * 默认焦点放在取消；确认回调由页面执行 mutations。
 *
 * 边界：不做写操作、不提供强制删除/反向降级入口；引用未读取完成时禁用确认并说明原因。
 *
 * 依赖方向：`features/model-library/queries` + `components/layout/ConfirmDialog`；禁止依赖页面。
 *
 * 关键不变量：删除不提供强制项；409 冲突由页面映射为可读原因并保持原状态。
 */
import type { ReactNode } from "react";

import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import styles from "./ModelLibrary.module.css";
import { useModelReferencesQuery } from "../queries";

/** 确认层表面（客户端 Sheet / 管理台 Dialog）。 */
export type ModelConfirmSurface = "sheet" | "dialog";

/** 删除模型确认属性。 */
export interface DeleteModelDialogProps {
  readonly open: boolean;
  readonly modelId: string | null;
  readonly modelName: string;
  readonly pending: boolean;
  readonly error: ReactNode;
  readonly surface: ModelConfirmSurface;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 硬删除确认：展示引用清单与不可恢复说明。 */
export function DeleteModelDialog({
  open,
  modelId,
  modelName,
  pending,
  error,
  surface,
  onCancel,
  onConfirm,
}: DeleteModelDialogProps) {
  const references = useModelReferencesQuery(modelId, open && modelId !== null);
  const data = references.data;
  const blocked = data === undefined ? false : data.bindings > 0 || data.activeTargets > 0 || data.activeRuns > 0;
  const description = (
    <span className={styles.formStack}>
      <span>删除是硬删除，模型与当前指针会被移除且不可恢复；目录中不再出现。</span>
      {references.isLoading ? (
        <span>正在读取引用清单…</span>
      ) : references.isError ? (
        <span role="alert">引用清单读取失败，不能安全删除；请重试。</span>
      ) : data ? (
        <span className={styles.statusList}>
          <span className={styles.statusItem}>物品绑定：{data.bindings} 件</span>
          <span className={styles.statusItem}>未终结 target：{data.activeTargets} 个</span>
          <span className={styles.statusItem}>活跃 run：{data.activeRuns} 个</span>
          {blocked && (
            <span className={styles.statusItem}>
              仍有引用：请先在物品域解绑或更换绑定，并取消/等待生成结束，再删除。
            </span>
          )}
        </span>
      ) : null}
    </span>
  );
  return (
    <ConfirmDialog
      open={open}
      title={`删除「${modelName}」？`}
      description={description}
      confirmLabel="删除模型"
      tone="danger"
      surface={surface}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="model-delete-dialog"
      {...(surface === "sheet" ? { portalTarget: ".app" } : {})}
    />
  );
}

/** 提升模型确认属性。 */
export interface PromoteModelDialogProps {
  readonly open: boolean;
  readonly modelName: string;
  readonly pending: boolean;
  readonly error: ReactNode;
  readonly surface: ModelConfirmSurface;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 家庭 → 系统提升确认：可见性扩大且不可逆，无反向入口。 */
export function PromoteModelDialog({
  open,
  modelName,
  pending,
  error,
  surface,
  onCancel,
  onConfirm,
}: PromoteModelDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title={`把「${modelName}」提升为系统模型？`}
      description={
        <span className={styles.formStack}>
          <span>提升会把模型原地变为系统作用域：同一 id、同一当前版本与已有物品绑定不变。</span>
          <span>可见性会扩大到所有家庭，且不可逆；没有「系统 → 家庭」降级入口。</span>
          <span>提升要求模型已有满足条件的已发布 revision；失败时保留原作用域。</span>
        </span>
      }
      confirmLabel="提升为系统模型"
      tone="primary"
      surface={surface}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="model-promote-dialog"
      {...(surface === "sheet" ? { portalTarget: ".app" } : {})}
    />
  );
}

/** 发布覆盖确认属性。 */
export interface PublishRevisionDialogProps {
  readonly open: boolean;
  readonly modelName: string;
  readonly contentDigest: string;
  readonly pending: boolean;
  readonly error: ReactNode;
  readonly surface: ModelConfirmSurface;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 发布当前指针确认：说明会替换当前指针（不是历史回滚）。 */
export function PublishRevisionDialog({
  open,
  modelName,
  contentDigest,
  pending,
  error,
  surface,
  onCancel,
  onConfirm,
}: PublishRevisionDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title={`发布「${modelName}」的新当前版本？`}
      description={
        <span className={styles.formStack}>
          <span>
            当前指针会被替换为内容 {contentDigest.replace(/^sha256:/u, "").slice(0, 8)}
            ；既有物品绑定不会自动迁移，后续新绑定只指向当前版本。
          </span>
          <span>发布前会重新校验 revision 归属、审核状态、RuntimeProfile 与资产完整性。</span>
          <span>没有发布历史、回滚或取消发布入口。</span>
        </span>
      }
      confirmLabel="发布当前版本"
      tone="primary"
      surface={surface}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="model-publish-dialog"
      {...(surface === "sheet" ? { portalTarget: ".app" } : {})}
    />
  );
}

/** 家庭预览确认属性。 */
export interface PreviewConfirmDialogProps {
  readonly open: boolean;
  readonly modelName: string;
  readonly contentDigest: string;
  readonly pending: boolean;
  readonly error: ReactNode;
  readonly surface: ModelConfirmSurface;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 家庭预览确认：同一事务批准 revision、发布当前指针并在关联物品时切换绑定。 */
export function PreviewConfirmDialog({
  open,
  modelName,
  contentDigest,
  pending,
  error,
  surface,
  onCancel,
  onConfirm,
}: PreviewConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      title={`确认并发布「${modelName}」？`}
      description={
        <span className={styles.formStack}>
          <span>
            内容 {contentDigest.replace(/^sha256:/u, "").slice(0, 8)} 会通过审核并成为当前发布版本；
            如果它来自物品生成任务，该物品的绑定会在同一事务切换到该精确内容。
          </span>
          <span>任一步失败会整体回滚，物品继续使用原绑定。</span>
        </span>
      }
      confirmLabel="确认并发布"
      tone="primary"
      surface={surface}
      pending={pending}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
      testId="model-preview-confirm-dialog"
      {...(surface === "sheet" ? { portalTarget: ".app" } : {})}
    />
  );
}
