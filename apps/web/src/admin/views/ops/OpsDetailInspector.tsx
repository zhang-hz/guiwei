/**
 * 管理台「运维中心」详情 Inspector：数据恢复 / 站点与发布 / 主机与计划 /
 * 操作详情 / 关注项 五个只读详情面，复用管理台 `DesktopInspector` 骨架。
 *
 * 职责：把 `ops-detail-model` 的分区/键值/紧凑表格渲染到右侧 Inspector；
 * 底部只放该详情面自己的写动作（备份/校验/清理/续期/重放）。
 *
 * 边界：详情面数据来自首屏同一份只读状态，不发起额外查询；<1280 自动变覆盖抽屉
 * （由共享桌面组件处理）；不展示主机路径/密钥；原始消息只在操作详情出现，可复制。
 */
import { useState } from "react";

import { MetaRow } from "../../../components/Bits";
import { Button, LinkButton } from "../../../components/ui";
import styles from "../../../components/screens/AdminOps.module.css";
import { DesktopInspector, DesktopInspectorSection } from "../../../components/desktop/Inspector";
import { adminToast } from "../../app/admin-runtime";
import { toneBadgeClass } from "./model";
import { copyOpsText } from "./ops-clipboard";
import { OPS_DETAIL_TITLES, type OpsActionKind, type OpsDetailKind } from "./ops-model";
import type { OpsDetailModel } from "./ops-detail-model";

/** 详情 Inspector 属性。 */
export interface OpsDetailInspectorProps {
  /** 当前详情面；null 表示关闭。 */
  kind: OpsDetailKind | null;
  /** 详情面模型；数据未就绪时为 null（显示不可用说明）。 */
  model: OpsDetailModel | null;
  /** 当前角色是否可执行写动作（owner）。 */
  canOperate: boolean;
  /** 是否有动作在排队/执行中。 */
  busy: boolean;
  /** 操作详情：原始主机消息（可复制）；其它详情面为 null。 */
  rawMessage?: string | null;
  /** 操作详情：失败重放入口。 */
  onReplay?: () => void;
  onClose: () => void;
  onAction: (action: OpsActionKind) => void;
}

/** 详情页脚写动作。 */
function DetailActions({
  kind,
  model,
  canOperate,
  busy,
  rawMessage,
  onReplay,
  onAction,
}: Pick<OpsDetailInspectorProps, "kind" | "model" | "canOperate" | "busy" | "rawMessage" | "onReplay" | "onAction">) {
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const actions = model?.actions ?? [];
  const showReplay = kind === "activity" && onReplay !== undefined;
  const showCopy = kind === "activity" && Boolean(rawMessage);
  if (!canOperate && !showCopy) return undefined;
  return (
    <div className="adm-inspector-actions">
      {canOperate
        ? actions.map((action) => (
            <Button
              key={action}
              variant={action === "backup" ? "primary" : "ghost"}
              size="sm"
              disabled={busy}
              title={busy ? "已有操作在排队或执行中，完成后可再次执行" : undefined}
              onClick={() => onAction(action)}
              testId={`admin-ops-detail-action-${action}`}
            >
              {action === "backup"
                ? "立即备份"
                : action === "verify"
                  ? "校验备份"
                  : action === "gc"
                    ? "清理旧版本"
                    : "证书续期"}
            </Button>
          ))
        : null}
      {showReplay && canOperate ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          title={busy ? "已有操作在排队或执行中，完成后可再次执行" : "以新请求再次执行；原失败记录保留"}
          onClick={onReplay}
          testId="admin-ops-detail-replay"
        >
          重放失败操作
        </Button>
      ) : null}
      {showCopy ? (
        <LinkButton
          tone="neutral"
          onClick={() => {
            void copyOpsText(rawMessage ?? "").then((ok) => {
              setCopied(ok ? "ok" : "fail");
              if (ok) adminToast.success("已复制主机消息");
              else adminToast.error("复制失败", "请手动选中消息文本。");
            });
          }}
          testId="admin-ops-detail-copy-message"
        >
          {copied === "ok" ? "已复制" : copied === "fail" ? "复制失败，请手动选中" : "复制主机消息"}
        </LinkButton>
      ) : null}
    </div>
  );
}

/** 详情 Inspector。 */
export function OpsDetailInspector({
  kind,
  model,
  canOperate,
  busy,
  rawMessage,
  onReplay,
  onClose,
  onAction,
}: OpsDetailInspectorProps) {
  if (!kind) return null;
  const title = model?.title ?? OPS_DETAIL_TITLES[kind];
  const meta = kind === "activity" ? model?.subtitle ?? undefined : undefined;
  return (
    <DesktopInspector
      open
      title={title}
      {...(model?.subtitle ? { subtitle: model.subtitle } : {})}
      {...(meta ? { meta } : {})}
      onClose={onClose}
      testId="admin-inspector"
      closeTestId="admin-inspector-close"
      actions={
        <DetailActions
          kind={kind}
          model={model}
          canOperate={canOperate}
          busy={busy}
          rawMessage={rawMessage}
          onReplay={onReplay}
          onAction={onAction}
        />
      }
    >
      {!model ? (
        <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-ops-detail-empty">
          正在读取详情；若持续为空请刷新页面。
        </p>
      ) : model.unavailable ? (
        <DesktopInspectorSection id="unavailable" title="暂不可用">
          <p className={`adm-ops__hint ${styles.hint}`} data-testid="admin-ops-detail-unavailable">
            {model.unavailable}
          </p>
        </DesktopInspectorSection>
      ) : (
        model.sections.map((section) => (
          <DesktopInspectorSection
            key={section.id}
            id={section.id}
            title={section.title}
            aside={
              section.statusLabel ? (
                <span className={toneBadgeClass(section.statusTone ?? "muted")}>{section.statusLabel}</span>
              ) : undefined
            }
          >
            {section.lines.map((line) => (
              <MetaRow key={`${section.id}-${line.label}`} label={line.label}>
                <span className={line.mono ? `${styles.mono} ocenter-detail__mono` : undefined} title={line.title}>
                  {line.value}
                </span>
              </MetaRow>
            ))}
            {section.table ? (
              <div className="ocenter-detail-table-wrap">
                <table
                  className="adm-table ocenter-detail-table"
                  data-testid={`admin-ops-detail-table-${section.id}`}
                >
                  <thead>
                    <tr>
                      {section.table.headers.map((header) => (
                        <th key={header} scope="col" className="adm-divider-bottom t-caption-2 t-tertiary">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.table.rows.map((row, rowIndex) => (
                      <tr key={`${section.id}-row-${String(rowIndex)}`}>
                        {row.map((cell, cellIndex) => (
                          <td
                            key={`${section.id}-cell-${String(rowIndex)}-${String(cellIndex)}`}
                            className="adm-divider-bottom t-caption t-secondary"
                          >
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {section.note ? <p className={`adm-ops__hint ${styles.hint}`}>{section.note}</p> : null}
          </DesktopInspectorSection>
        ))
      )}
    </DesktopInspector>
  );
}
