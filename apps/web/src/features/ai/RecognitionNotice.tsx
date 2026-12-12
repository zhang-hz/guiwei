/**
 * AI 识别失败的明确错误面板，以及用户主动退出手动填写后的持续标注。
 *
 * 只消费归一后的 {@link RecognizeOutcome}：失败时展示原因/错误编号/requestId 与
 * 「重试识别」「改用手动填写」「改用条码」三个用户动作；**不自动进入任何替代流程**。
 *
 * 视觉归属：页头/提示/动作列使用 `components/screens/AddFlow*` 的共享视觉块，
 * 诊断信息块使用 `AddRecognition.module.css`；本组件不写页面级样式。
 *
 * 依赖方向：features/ai → components（ui/layout/screens 与 lib/icons）；不导入 screens。
 */
import { Icon } from "../../lib/icons";
import { Button } from "../../components/ui";
import { AddHero } from "../../components/screens/AddFlowPanels";
import flowStyles from "../../components/screens/AddFlow.module.css";
import styles from "../../components/screens/AddRecognition.module.css";
import { AI_MANUAL_EXIT_NOTICE, type RecognizeOutcome } from "./recognize";

/** 用户动作回调（均可选；调用方按当前是否已有照片决定是否渲染重试）。 */
interface RecognitionActions {
  retryBusy?: boolean;
  onRetry?: () => void;
  onManual?: () => void;
  /** 条码替代出口。 */
  onScan?: () => void;
}

/**
 * 识别失败面板内容。
 *
 * 组件自带内容流容器（`.add-body`，页面布局类）与 `add-recognition-error` 锚点，
 * 保持与 e2e/单测一致的 DOM 层级（页头 / 失败原因 / 诊断信息 / 动作列）。
 *
 * @param props 见 {@link RecognitionActions} 与下方 props 说明。
 * @returns 失败阶段的内容块；非失败状态返回 null。
 */
export function RecognitionFailure({
  outcome,
  retryBusy = false,
  onRetry,
  onManual,
  onScan,
}: {
  outcome: RecognizeOutcome;
} & RecognitionActions) {
  if (outcome.status !== "failed" || outcome.failure === null) return null;
  const failure = outcome.failure;
  return (
    <div className="add-body" data-testid="add-recognition-error">
      <AddHero
        eyebrow="AI 识别"
        title="这次没有完成识别"
        caption="照片已保存，但 AI 没有返回可用草稿。你可以重试，或由你选择手动填写；系统不会自动切换。"
      />

      <div
        className="inline-feedback inline-feedback--error"
        role="alert"
        data-testid="add-recognition-error-message"
      >
        <Icon name="shield" size={14} strokeWidth={2} />
        <span>{failure.message}</span>
      </div>

      <dl className={styles.errorMeta} data-testid="add-recognition-error-meta">
        <div>
          <dt>问题编号</dt>
          <dd>{failure.code}</dd>
        </div>
        {failure.requestId !== null && (
          <div>
            <dt>请求编号</dt>
            <dd>{failure.requestId}</dd>
          </div>
        )}
        {failure.retryAfterSeconds !== null && (
          <div>
            <dt>建议等待</dt>
            <dd>{failure.retryAfterSeconds} 秒</dd>
          </div>
        )}
      </dl>

      <div className={flowStyles.actions}>
        {onRetry && failure.retryable && (
          <Button
            variant="primary"
            block
            disabled={retryBusy}
            onClick={onRetry}
            testId="add-recognition-retry"
          >
            <Icon name="sparkle" size={16} strokeWidth={2} />
            {retryBusy ? "正在重试…" : "重试识别"}
          </Button>
        )}
        {onManual && (
          <Button variant="ghost" block onClick={onManual} testId="add-recognition-manual">
            <Icon name="pencil" size={16} strokeWidth={2} />
            改用手动填写
          </Button>
        )}
        {onScan && (
          <Button variant="ghost" block onClick={onScan} testId="add-recognition-scan">
            <Icon name="scan" size={16} strokeWidth={2} />
            改用条码
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * 用户已主动退出手动填写后的持续标注。
 *
 * 只渲染 `status=manual`；识别成功/失败都不使用本组件。
 *
 * @param props 见 {@link RecognitionActions} 与下方 props 说明。
 * @returns 共享行内提示条；非手动状态返回 null。
 */
export function RecognitionNotice({
  outcome,
  hasPhoto,
  retryBusy = false,
  onRetry,
  onScan,
}: {
  outcome: RecognizeOutcome | null;
  hasPhoto: boolean;
} & RecognitionActions) {
  if (outcome?.status !== "manual") return null;
  return (
    <div
      className="inline-feedback inline-feedback--notice"
      role="status"
      data-testid="add-recognition-notice"
      data-tone="manual"
    >
      <Icon name="pencil" size={14} strokeWidth={2} />
      <span>{outcome.notice ?? AI_MANUAL_EXIT_NOTICE}</span>
      {hasPhoto && onRetry && (
        <Button
          variant="ghost"
          size="sm"
          disabled={retryBusy}
          onClick={onRetry}
          testId="add-recognition-retry"
        >
          {retryBusy ? "正在重试…" : "重试 AI 识别"}
        </Button>
      )}
      {onScan && (
        <Button variant="ghost" size="sm" onClick={onScan} testId="add-recognition-scan">
          改用条码
        </Button>
      )}
    </div>
  );
}
