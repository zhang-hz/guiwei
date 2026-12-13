/**
 * 批次面板：批次状态、创建/更新时间与取消动作。
 *
 * 职责：渲染 `ModelBatchView`；取消批次把未启动 target 置取消，运行中的 target 请求取消其 Run。
 *
 * 边界：批次不进入目录、不导出、不构成发布语义；终态批次可被服务端清理。
 * `GET /model-batches/:batchId` 返回批次与逐项 target 状态（按 createdAt 升序），
 * 面板只读展示逐项状态，操作入口在各模型工作台/Run 面板。
 *
 * 依赖方向：`features/model-library` 视图模型 + 共享原语；禁止依赖页面。
 */
import type { ModelBatchDetailView } from "@guiwei/shared";

import { Badge, CardSection, ListRow, SectionHeader } from "../../../components/layout";
import { Button } from "../../../components/ui";
import styles from "./ModelLibrary.module.css";

import {
  BATCH_STATUS_LABELS,
  TARGET_STATUS_LABELS,
  batchStatusTone,
  formatModelTime,
  targetStatusTone,
} from "../view-model";

/** 批次面板属性。 */
export interface BatchPanelProps {
  readonly batch: ModelBatchDetailView;
  /** 取消批次（页面二次确认后调用）。 */
  readonly onCancel: () => void;
  /** 打开某模型工作台详情（批次内 target 逐项状态入口）。 */
  readonly onOpenModel?: (modelId: string) => void;
  /** 动作提交中。 */
  readonly pending: boolean;
  /** 动作失败的可读原因。 */
  readonly actionError: string | null;
}

/** 批次面板。 */
export function BatchPanel({ batch, onCancel, onOpenModel, pending, actionError }: BatchPanelProps) {
  const cancelable = batch.status === "open" || batch.status === "running";
  return (
    <div className={styles.detailStack}>
      <SectionHeader title={batch.name} />
      <div className={styles.detailHead}>
        <Badge tone={batchStatusTone(batch.status)}>{BATCH_STATUS_LABELS[batch.status]}</Badge>
      </div>
      <div className={styles.detailMeta}>
        <span>状态 {BATCH_STATUS_LABELS[batch.status]}</span>
        <span>创建 {formatModelTime(batch.createdAt)}</span>
        <span>更新 {formatModelTime(batch.updatedAt)}</span>
      </div>
      <CardSection title="批次内 target" variant="panel" density="compact">
        {batch.targets.length === 0 ? (
          <p className={styles.noticeBody}>批次内还没有 target。</p>
        ) : (
          <ul className={styles.statusList}>
            {batch.targets.map((target) => (
              <li key={target.id}>
                <ListRow
                  title={`target ${target.id.slice(0, 8)}`}
                  caption={`模型 ${target.modelId.slice(0, 8)} · 更新 ${formatModelTime(target.updatedAt)}`}
                  trailing={
                    <Badge tone={targetStatusTone(target.status)}>
                      {TARGET_STATUS_LABELS[target.status]}
                    </Badge>
                  }
                  testId={`model-batch-target-${target.id}`}
                />
              </li>
            ))}
          </ul>
        )}
      </CardSection>

      <CardSection title="批次语义" variant="panel" density="compact">
        <p className={styles.noticeBody}>
          批次只把多个 target 编组便于跟踪；状态由 target 汇总，不进入目录、不导出、不构成发布语义。
        </p>
        <p className={styles.noticeBody}>
          逐项 target 状态在对应模型的工作台行与 Run 面板查看。
        </p>
        {onOpenModel && (
          <div className={styles.detailActions}>
            <Button variant="secondary" size="sm" onClick={() => onOpenModel("")}>
              打开模型工作台
            </Button>
          </div>
        )}
      </CardSection>
      <div className={styles.detailActions}>
        {cancelable && (
          <Button variant="danger" size="sm" disabled={pending} onClick={onCancel}>
            取消批次
          </Button>
        )}
      </div>
      {!cancelable && <p className={styles.formHint}>批次已进入终态，不再显示取消入口。</p>}
      {actionError && (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          <span className={styles.noticeTitle}>操作没有完成</span>
          <p className={styles.noticeBody}>{actionError}</p>
        </div>
      )}
    </div>
  );
}
