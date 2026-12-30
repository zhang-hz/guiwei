/**
 * LabelStatusRow：物品/收纳盒详情页的「标签」行（E2/E3 同源实例）。
 *
 * 职责：读取实体标签行，展示码（可复制）与派生状态句；editor 点击打开 LabelsSheet，
 * 无码/已停用时给「生成编码 / 换新码」出口；已导出未贴好时给「已贴好」快捷动作。
 * viewer 只读：显示码与状态 + 权限说明，不打开 Sheet。
 *
 * 边界：不实现打印/分享（LabelsSheet 负责）；离线只显示会话内缓存的码与状态句，
 * 写动作禁用并解释；不自行写状态（唯一记录入口在 LabelSheet 的写操作）。
 * 传入 `actionLabel` 时把「打印/分享」等文字动作单独放一行（码串需要完整可读宽度）。
 * 写/复制反馈全部走行内说明：本组件可能位于 Sheet 内，全局 Toast 会压在浮层上。
 */
import { useState } from "react";

import type { LabelEntityType } from "../../../data/datasource/types";
import { useOnlineStatus } from "../../../data/query/use-online-status";
import { Icon } from "../../../lib/icons";
import { Stack } from "../../../components/layout";
import { IconButton, LinkButton } from "../../../components/ui";
import { CodeChip } from "../../codes/components/CodeChip";
import { describeLabelError, entityLabelCaption } from "../../codes/model";
import { useEntityLabelQuery } from "../../codes/queries";
import { useIssueCodeMutation } from "../../codes/mutations";
import { useCreateLabelPrintMutation } from "../mutations";
import { LabelsSheet } from "./LabelsSheet";
import styles from "./labels-rows.module.css";

export interface LabelStatusRowProps {
  entityType: LabelEntityType;
  entityId: string;
  entityName: string;
  canWrite: boolean;
  /**
   * 有码时行尾动作的文案（如「打印 / 分享标签」）。
   *
   * 不传时保持默认的图标入口（chevron）；传入后改为文字动作，让「标签与编码」
   * 区块里的码行能直接说明可做打印/分享，而不是再挤一排同权图标。
   */
  actionLabel?: string;
  /** 父级数据变化后回调（父级可刷新自身详情）。 */
  onChanged?: () => void;
  testId?: string;
}

/** 渲染标签行。 */
export function LabelStatusRow({
  entityType,
  entityId,
  entityName,
  canWrite,
  actionLabel,
  onChanged,
  testId = "label-status-row",
}: LabelStatusRowProps) {
  const online = useOnlineStatus();
  const [feedback, setFeedback] = useState<{ tone: "notice" | "error"; text: string } | null>(null);
  const rowQuery = useEntityLabelQuery(entityType, entityId);
  const issue = useIssueCodeMutation();
  const stuck = useCreateLabelPrintMutation();
  const [sheetOpen, setSheetOpen] = useState(false);
  const row = rowQuery.data?.items[0];
  const canMutate = canWrite && online;
  const activeCode = row?.code?.state === "active" ? row.code : null;

  const issueCode = () => {
    issue.mutate(
      { entityType, entityId },
      {
        onSuccess: (code) => {
          setFeedback({ tone: "notice", text: `已生成编码 ${code.code}` });
          onChanged?.();
        },
        onError: (error) => {
          const view = describeLabelError(error);
          setFeedback({
            tone: "error",
            text: `${view.title}${view.description ? ` ${view.description}` : ""}`,
          });
        },
      },
    );
  };

  const confirmStuck = () => {
    if (!activeCode) return;
    stuck.mutate(
      { action: "stuck", items: [{ codeId: activeCode.id }] },
      {
        onSuccess: () => {
          setFeedback({ tone: "notice", text: "已记录为已贴好" });
          onChanged?.();
        },
        onError: (error) => {
          const view = describeLabelError(error);
          setFeedback({
            tone: "error",
            text: `${view.title}${view.description ? ` ${view.description}` : ""}`,
          });
        },
      },
    );
  };

  if (rowQuery.isPending) {
    return (
      <div className={styles.labelRow} data-testid={`${testId}-loading`} aria-hidden="true">
        <span className={styles.labelRowIcon} />
        <span className={styles.labelRowBody}>
          <span className={styles.labelRowCaption}>正在读取标签…</span>
        </span>
      </div>
    );
  }

  if (rowQuery.isError) {
    return (
      <div className={styles.labelRow} data-testid={`${testId}-error`} role="alert">
        <span className={styles.labelRowIcon}>
          <Icon name="qr" size={18} strokeWidth={1.9} />
        </span>
        <span className={styles.labelRowBody}>
          <span className={styles.labelRowTitle}>标签状态暂时读不到</span>
          <span className={styles.labelRowCaption}>{describeLabelError(rowQuery.error).title}</span>
        </span>
        <LinkButton onClick={() => void rowQuery.refetch()}>重试</LinkButton>
      </div>
    );
  }

  if (!row) return null;

  const openSheet = () => {
    if (!canWrite) return;
    setSheetOpen(true);
  };

  return (
    <>
      {/*
       * 整行可点只作触屏便捷，不声明 role="button"：行内有复制码/生成编码/已贴好等交互控件，
       * 嵌套 button 语义会让读屏与键盘行为分裂（点复制有冒泡打开 Sheet 的风险）。
       * 键盘/读屏用户通过行尾「打开标签操作」按钮进入 Sheet。
       */}
      <div
        className={styles.labelRow}
        data-testid={testId}
        data-print-state={row.printState}
        onClick={() => {
          if (activeCode && canWrite) openSheet();
        }}
      >
        <span className={styles.labelRowIcon} aria-hidden="true">
          <Icon name="qr" size={19} strokeWidth={1.8} />
        </span>
        <span className={styles.labelRowBody}>
          {activeCode ? (
            // 复制码的点击不冒泡到整行（避免复制时又打开 Sheet）。
            <span className={styles.labelRowCode} onClick={(event) => event.stopPropagation()}>
              <CodeChip
                code={activeCode.code}
                onCopied={() => setFeedback({ tone: "notice", text: "标签码已复制" })}
                onCopyError={() =>
                  setFeedback({ tone: "error", text: "复制失败，请长按选择标签码复制。" })
                }
              />
            </span>
          ) : (
            <span className={styles.labelRowTitle}>
              {row.printState === "retired" ? "标签已停用，需要换新码" : "还没有标签码"}
            </span>
          )}
          {activeCode ? (
            <span className={styles.labelRowCaption}>
              {entityLabelCaption(row)}
              {!online ? " · 当前离线" : ""}
            </span>
          ) : (
            !online && <span className={styles.labelRowCaption}>当前离线</span>
          )}
          {!canWrite && <span className={styles.labelRowCaption}>打印和分享需要编辑权限。</span>}
        </span>
        {activeCode && canWrite && actionLabel === undefined && (
          <IconButton
            label="打开标签操作"
            icon="chevronRight"
            size="sm"
            tone="ghost"
            testId={`${testId}-open`}
            onClick={(event) => {
              event.stopPropagation();
              openSheet();
            }}
          />
        )}
        {!activeCode && canMutate && (
          <LinkButton
            testId={`${testId}-issue`}
            disabled={issue.isPending}
            onClick={(event) => {
              event.stopPropagation();
              issueCode();
            }}
          >
            {issue.isPending ? "生成中…" : row.printState === "retired" ? "换新码" : "生成编码"}
          </LinkButton>
        )}
        {activeCode && row.printState === "exported" && canMutate && (
          <LinkButton
            testId={`${testId}-stuck`}
            disabled={stuck.isPending}
            onClick={(event) => {
              event.stopPropagation();
              confirmStuck();
            }}
          >
            {stuck.isPending ? "记录中…" : "已贴好"}
          </LinkButton>
        )}
      </div>

      {/*
       * 需要明确「打印/分享」文案时，动作另起一行右对齐：码串需要完整可读宽度，
       * 与复制按钮、动作共用一行会在窄屏互相挤压（码字宽 + 动作文案超过行宽）。
       */}
      {activeCode && canWrite && actionLabel !== undefined && (
        <Stack direction="horizontal" gap="tight" justify="end">
          <LinkButton
            testId={`${testId}-open`}
            onClick={(event) => {
              event.stopPropagation();
              openSheet();
            }}
          >
            {actionLabel}
          </LinkButton>
        </Stack>
      )}

      {feedback !== null && (
        <p
          className={styles.labelRowFeedback}
          data-tone={feedback.tone}
          role={feedback.tone === "error" ? "alert" : "status"}
          data-testid={`${testId}-feedback`}
        >
          {feedback.text}
        </p>
      )}

      {canWrite && (
        <LabelsSheet
          open={sheetOpen}
          context={{ entityType, entityId, entityName, locationShort: row.locationShort }}
          canWrite={canWrite}
          onClose={() => setSheetOpen(false)}
          onChanged={() => {
            void rowQuery.refetch();
            onChanged?.();
          }}
        />
      )}
    </>
  );
}
