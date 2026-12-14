/**
 * Run 面板：状态、阶段步骤条、已用时长、等待原因、候选预览入口与动作（继续/检查/取消/重新生成）。
 *
 * 职责：渲染 `GET /models/runs/:runId` 的当前投影；活跃时每秒刷新已用时长，按内容链阶段展示
 * 六步进度；按状态提供动作：运行中可取消（登记取消请求），等待补充要求时可继续，检查未完成时
 * 可重试检查；终态 Run 不可取消。
 *
 * 边界：不解释内容链阶段内部结构（未知阶段只展示原字符串）；不保存历史 Run 记录；
 * 「重试生成」是同一模型新建 target 与 run，不覆盖原记录（由页面编排）。
 *
 * 依赖方向：`features/model-library` 视图模型 + 共享原语；禁止依赖页面、数据层查询。
 *
 * 关键不变量：
 * - 失败/取消是终态，不显示可取消；取消执行中只表示「已请求取消」；
 * - 只有阶段属于稳定阶段集时才渲染步骤条，未知阶段不猜测进度；
 * - 已用时长从 `startedAt ?? createdAt` 起算，终态停在 `finishedAt`，每秒刷新只在活跃时存在。
 */
import { useEffect, useState } from "react";
import type { ModelLibraryDetail, ModelRunView } from "@guiwei/shared";

import { CardSection, SectionHeader } from "../../../components/layout";
import { Badge } from "../../../components/layout";
import { Textarea } from "../../../components/fields";
import { Button } from "../../../components/ui";
import styles from "./ModelLibrary.module.css";
import {
  formatModelTime,
  isRunCancelable,
  RUN_STAGE_LABELS,
  RUN_STAGE_ORDER,
  RUN_STATUS_LABELS,
  runStatusTone,
} from "../view-model";
import { DigestLabel, MetricFact } from "./model-facts";

/** 等待原因（内容链端口稳定枚举）→ 可读说明。 */
const WAITING_REASON_LABELS: Readonly<Record<string, string>> = {
  needs_revision: "等待补充要求后继续",
  needs_check: "检查未完成，可重试检查",
};

/** Run 面板属性。 */
export interface RunPanelProps {
  readonly run: ModelRunView;
  /** 内容链阶段（端口原值；未知时显示原字符串）。 */
  readonly stage?: string | undefined;
  /** 等待原因（端口原值）。 */
  readonly waitingReason?: string | undefined;
  /** 候选预览引用（可选；页面据此打开 revision 预览）。 */
  readonly previewRefs?: readonly string[] | undefined;
  /**
   * 工作台摘要（revision/target/run 计数）：详情不再承载工作台摘要，由 Run 面板补充；
   * 未加载详情时省略。
   */
  readonly workbenchSummary?: ModelLibraryDetail["workbenchSummary"] | undefined;
  /** 取消 Run（终态不可用）。 */
  readonly onCancel: () => void;
  /** 继续修改（仅等待补充要求时可用）。 */
  readonly onContinue: (feedback: string) => void;
  /** 重试检查（仅检查未完成时可用）。 */
  readonly onCheck: () => void;
  /** 重新生成：同一模型新建 target 与 run。 */
  readonly onRetryGenerate?: (() => void) | undefined;
  /** 打开候选 revision 预览。 */
  readonly onOpenRevision?: ((contentDigest: string) => void) | undefined;
  /** 动作提交中。 */
  readonly pending: boolean;
  /** 动作失败的可读原因。 */
  readonly actionError: string | null;
  /** 动作锚点前缀（管理台传 `admin-model`；缺省为 `model`）。 */
  readonly testIdPrefix?: string;
}

/** 已用时长格式：`m:ss`，≥1h 用 `h:mm:ss`。 */
function formatElapsed(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${Math.floor(totalSeconds / 60)}:${pad(seconds)}`;
}

/** 阅读等待原因：未知值原样展示（不假装理解内容链内部结构）。 */
function waitingReasonLabel(reason: string | undefined): string | null {
  if (!reason) return null;
  return WAITING_REASON_LABELS[reason] ?? reason;
}

/** Run 面板。 */
export function RunPanel({
  run,
  stage,
  waitingReason,
  previewRefs,
  workbenchSummary,
  onCancel,
  onContinue,
  onCheck,
  onRetryGenerate,
  onOpenRevision,
  pending,
  actionError,
  testIdPrefix = "model",
}: RunPanelProps) {
  const active = isRunCancelable(run);
  const cancelable = active && !run.cancelRequested;
  const continues = waitingReason === "needs_revision" && run.status === "running";
  const checks = waitingReason === "needs_check" && run.status === "running";
  const terminal = run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";
  const knownStage =
    stage !== undefined && (RUN_STAGE_ORDER as readonly string[]).includes(stage);
  const currentStageIndex = knownStage
    ? RUN_STAGE_ORDER.indexOf(stage as (typeof RUN_STAGE_ORDER)[number])
    : -1;
  const [feedback, setFeedback] = useState("");
  // 活跃时每秒刷新已用时长；终态不创建 interval，卸载时清理。
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);

  const startMs = Date.parse(run.startedAt ?? run.createdAt);
  const endMs = run.finishedAt !== null ? Date.parse(run.finishedAt) : active ? now : startMs;
  const elapsed =
    Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs
      ? formatElapsed(endMs - startMs)
      : "0:00";

  return (
    <div className={styles.detailStack}>
      <SectionHeader title="生成运行" />
      <div className={styles.detailHead}>
        <Badge tone={runStatusTone(run.status)}>{RUN_STATUS_LABELS[run.status]}</Badge>
        <span data-testid="run-elapsed">已用 {elapsed}</span>
        {run.cancelRequested && (
          <span className={styles.formHint}>已请求取消；内容链在检查点停止</span>
        )}
        {stage !== undefined && stage !== "" && !knownStage && (
          <span className={styles.formHint}>阶段 {stage}</span>
        )}
      </div>

      {knownStage && (
        <ol className={styles.runStages} data-testid="run-stage-steps" aria-label="生成阶段">
          {RUN_STAGE_ORDER.map((step, index) => {
            const state =
              index < currentStageIndex ? "done" : index === currentStageIndex ? "current" : "pending";
            return (
              <li
                key={step}
                className={styles.runStage}
                data-state={state}
                aria-current={state === "current" ? "step" : undefined}
              >
                <span className={styles.runStageBar} aria-hidden="true" />
                <span className={styles.runStageLabel}>{RUN_STAGE_LABELS[step]}</span>
              </li>
            );
          })}
        </ol>
      )}

      {waitingReasonLabel(waitingReason) && (
        <div className={styles.notice} data-testid="run-waiting-reason">
          <span className={styles.noticeTitle}>等待</span>
          <p className={styles.noticeBody}>{waitingReasonLabel(waitingReason)}</p>
        </div>
      )}

      {previewRefs !== undefined && previewRefs.length > 0 && (
        <CardSection title="候选内容" variant="panel" density="compact">
          <ul className={styles.statusList}>
            {previewRefs.map((reference) => {
              const contentDigest = /^sha256:[0-9a-f]{64}$/u.test(reference) ? reference : null;
              return (
                <li key={reference} className={styles.statusItem}>
                  {contentDigest ? (
                    <DigestLabel digest={contentDigest} prefix="候选" />
                  ) : (
                    <span className={styles.formHint}>内容链工作预览引用（不可直接预览）</span>
                  )}
                  {onOpenRevision && contentDigest && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => onOpenRevision(contentDigest)}
                    >
                      预览候选
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </CardSection>
      )}

      {run.errorSummary && (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert" data-testid="run-error">
          <span className={styles.noticeTitle}>运行失败</span>
          <p className={styles.noticeBody}>
            {run.errorCode ? `${run.errorCode} · ` : ""}
            {run.errorSummary}
          </p>
        </div>
      )}

      <CardSection title="运行摘要" variant="panel" density="compact">
        <div className={styles.factGrid}>
          <MetricFact label="状态" value={RUN_STATUS_LABELS[run.status]} />
          <MetricFact label="开始" value={formatModelTime(run.startedAt) || "尚未开始"} />
          <MetricFact label="结束" value={formatModelTime(run.finishedAt) || "—"} />
          <MetricFact label="取消请求" value={run.cancelRequested ? "已登记" : "无"} />
        </div>
      </CardSection>

      {workbenchSummary !== undefined && (
        <CardSection title="关联摘要" variant="panel" density="compact">
          <div className={styles.factGrid}>
            <MetricFact label="revision 总数" value={workbenchSummary.revisionCount} />
            <MetricFact label="待审 revision" value={workbenchSummary.pendingReviewCount} />
            <MetricFact label="未终结 target" value={workbenchSummary.activeTargetCount} />
            <MetricFact label="活跃 run" value={workbenchSummary.activeRunCount} />
          </div>
        </CardSection>
      )}

      {continues && (
        <Textarea
          label="补充要求"
          value={feedback}
          onChange={setFeedback}
          rows={2}
          maxLength={2000}
          hint="会随 Run 继续提交给内容链"
          placeholder="例如：把开口改成圆角、颜色再暖一点"
        />
      )}

      <div className={styles.detailActions}>
        {continues && (
          <Button
            variant="primary"
            size="sm"
            testId={`${testIdPrefix}-run-continue`}
            disabled={pending || feedback.trim().length === 0}
            onClick={() => onContinue(feedback.trim())}
          >
            继续修改
          </Button>
        )}
        {checks && (
          <Button
            variant="secondary"
            size="sm"
            testId={`${testIdPrefix}-run-check`}
            disabled={pending}
            onClick={onCheck}
          >
            重试检查
          </Button>
        )}
        {cancelable && (
          <Button
            variant="danger"
            size="sm"
            testId={`${testIdPrefix}-run-cancel`}
            disabled={pending}
            onClick={onCancel}
          >
            取消运行
          </Button>
        )}
        {terminal && onRetryGenerate && (
          <Button variant="secondary" size="sm" disabled={pending} onClick={onRetryGenerate}>
            重新生成
          </Button>
        )}
      </div>

      {active && (
        <p className={styles.formHint} data-testid="run-active-hint">
          关闭后仍会继续生成；可在工作台查看进展。
        </p>
      )}
      {terminal && (
        <p className={styles.formHint}>
          生成已结束；重新生成会为同一模型新建生成目标与运行，不覆盖原记录。
        </p>
      )}
      {actionError && (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert" data-testid="run-action-error">
          <span className={styles.noticeTitle}>操作没有完成</span>
          <p className={styles.noticeBody}>{actionError}</p>
        </div>
      )}
    </div>
  );
}
