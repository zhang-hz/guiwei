/**
 * 任务取消按钮（管理台）：queued/running 可取消，终态禁用；取消前就地确认。
 *
 * 职责：只做取消确认与按钮状态，实际取消命令由父组件注入；不轮询、不做本地重试，
 * 任务结束以 `GET /jobs/:id` 轮询/详情快照为准。
 *
 * 边界：不判断任务业务语义（任何任务类型共用）；不伪造终态。
 *
 * 依赖方向：共享 Button 与 admin 原语；禁止依赖页面。
 */
import { useEffect, useState } from "react";
import type { Job } from "@guiwei/shared";

import { Button } from "../../components/ui";

/** 取消视图（按钮文案/禁用原因）。 */
interface CancelView {
  readonly label: string;
  readonly disabled: boolean;
  readonly reason: string | null;
}

/** 由任务状态派生取消按钮视图。 */
function cancelView(job: Job | null, online: boolean): CancelView {
  if (!online) {
    return { label: "取消任务", disabled: true, reason: "当前离线，取消需要联网" };
  }
  if (job === null) {
    return { label: "取消任务", disabled: true, reason: "任务状态未知" };
  }
  if (job.cancelRequestedAt !== null) {
    return { label: "已请求取消", disabled: true, reason: "已登记取消请求，等待执行到检查点" };
  }
  if (job.status === "queued" || job.status === "running") {
    return { label: "取消任务", disabled: false, reason: null };
  }
  return { label: "取消任务", disabled: true, reason: "任务已结束，不能取消" };
}

/** 任务取消确认文案。 */
const CANCEL_CONFIRM = "取消会在下一个检查点结束任务；已产生的产物保留，未完成部分不会重试。";

/** 管理台任务取消按钮。 */
export function JobCancelAction({
  job,
  online = true,
  busy = false,
  testId,
  onCancel,
}: {
  job: Job | null;
  online?: boolean;
  busy?: boolean;
  testId: string;
  onCancel: () => void;
}) {
  const view = cancelView(job, online);
  const [confirming, setConfirming] = useState(false);

  // 任务状态变化（例如已登记取消）时收起确认，避免对终态重复提交。
  useEffect(() => {
    setConfirming(false);
  }, [job?.id, job?.status, job?.cancelRequestedAt]);

  if (confirming) {
    return (
      <div className="adm-inline-notice" role="alertdialog" aria-label="确认取消任务">
        <p className="adm-hint">{CANCEL_CONFIRM}</p>
        <div className="adm-row-actions">
          <Button
            variant="danger"
            size="sm"
            testId={`${testId}-confirm`}
            onClick={() => {
              setConfirming(false);
              onCancel();
            }}
          >
            确认取消
          </Button>
          <Button
            variant="ghost"
            size="sm"
            testId={`${testId}-dismiss`}
            onClick={() => setConfirming(false)}
          >
            保留任务
          </Button>
        </div>
      </div>
    );
  }

  return (
    <span className="adm-row-actions">
      <Button
        variant="danger"
        size="sm"
        testId={testId}
        disabled={view.disabled || busy}
        title={view.reason ?? undefined}
        onClick={() => setConfirming(true)}
      >
        {busy ? "正在提交…" : view.label}
      </Button>
      {view.reason && (
        <span className="adm-hint" data-testid={`${testId}-reason`}>
          {view.reason}
        </span>
      )}
    </span>
  );
}
