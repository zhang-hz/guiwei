/**
 * ScanResultView：扫码/手输的单一结果界面（命中/回收站/停用/未知/非标签/网络失败）。
 *
 * 职责：第一屏回答「是什么、在哪、怎么去」，位置与状态行全部用用户文案（不直出枚举值）；
 * 动作按层级收敛：底部主操作固定在脚手架底栏（由页面通过 actionBar 提供），
 * 本组件只渲染结果卡与「次操作一行 + 更多」；维护动作（打印/转移/停用）收进更多 Sheet。
 *
 * 边界：
 * - 不发起请求、不解析错误码文案（outcome 已由页面准备）；
 * - 不做第二套结果 UI（扫码与手输同源）；
 * - viewer 只读：写动作入口由 canWrite 控制，只读时给出原因；
 * - 「再扫一个」属于导航行动作（页面提供），不再占用内容区动作层；
 * - 本组件不渲染 primary：所有状态的主操作统一由页面 ActionBar 承担，避免同屏两个 primary。
 *
 * 依赖方向：React、lib/icons、共享 DTO、codes.model、物品状态文案；不导入数据层。
 */
import type { ReactNode } from "react";
import type { CodeResolveResponse } from "@guiwei/shared";

import { Icon } from "../../../lib/icons";
import { API_BASE_PATH } from "@guiwei/shared/http";
import { retiredSentence, type LabelErrorView } from "../model";
import styles from "./codes.module.css";
import { LinkButton } from "../../../components/ui";
import { CodeChip } from "./CodeChip";
import { ITEM_STATUS_LABELS } from "../../item/model";

/** 扫码结果页可呈现的结果（服务端 resolve union + 本地预检/网络失败）。 */
export type ScanOutcome =
  | { readonly kind: "resolved"; readonly resolve: CodeResolveResponse }
  | { readonly kind: "not_label"; readonly message: string }
  | { readonly kind: "error"; readonly error: LabelErrorView };

/** 「加入待归位」动作的本地状态：成功后就地确认，避免重复写。 */
export type ScanInboxState = "idle" | "pending" | "done";

export interface ScanResultViewProps {
  outcome: ScanOutcome;
  /** 是否可执行写动作（editor+）；viewer 只读并解释。 */
  canWrite: boolean;
  /** 是否可恢复回收站实体（admin+）。 */
  canRestore: boolean;
  /** 家庭时区（相对时间展示）。 */
  timeZone?: string;
  /** 次操作：查看物品详情（仅「带我去」时出现，避免与主操作同一目的地）。 */
  onViewDetail?: () => void;
  /** 次操作：加入待归位（stored 物品；编辑权限且在线时出现）。 */
  onAddToInbox?: () => void;
  /** 加入待归位的本地状态（idle/pending/done）。 */
  inboxState?: ScanInboxState;
  /** 加入待归位失败的行内原因。 */
  inboxError?: string | null;
  /** 更多：打开标签维护动作面板（打印/转移/停用）。 */
  onMore?: () => void;
  /** 输入标签码（手输兜底）。 */
  onManualInput: () => void;
  /** 未知码：重试查询。 */
  onRetryQuery?: () => void;
  /** 非标签结果：返回找物。 */
  onBackToFind?: () => void;
  /** 复制标签码成功（页面负责轻提示）。 */
  onCodeCopied?: () => void;
  /** 复制标签码失败（页面负责行内说明）。 */
  onCodeCopyError?: () => void;
  /** 复制失败行内说明（页面持有）。 */
  copyError?: string | null;
}

/** 照片内容地址（成员鉴权经 Cookie；只拼 URL，不发起请求）。 */
function photoUrl(fileId: string): string {
  return `${API_BASE_PATH}/media/${encodeURIComponent(fileId)}/content`;
}

/** 物品生命周期的中文文案；未知状态不直出英文枚举。 */
function itemStatusText(status: string): string {
  return ITEM_STATUS_LABELS[status] ?? "状态未知";
}

/** 件数文案：数量 + 单位；单位缺失时退回「件」。 */
function quantityText(quantity: number, unit: string): string {
  return `${quantity}${unit.trim().length > 0 ? unit : "件"}`;
}

/** 位置行：路径缺失时明确说「还没有位置」，并给出归位去向。 */
function LocationLine({ located, path, isItem }: { located: boolean; path: string; isItem: boolean }) {
  return (
    <div className={styles.location} data-testid="scan-result-location">
      <Icon name="pin" size={15} strokeWidth={1.9} />
      <span>{located ? path : isItem ? "还没有位置 · 加入待归位" : "还没有位置"}</span>
    </div>
  );
}

/** 非命中态的说明卡（回收站/停用/未知/非标签/网络失败共用结构）。 */
function ResultNotice({
  icon,
  title,
  children,
}: {
  icon: "trash" | "tag" | "search" | "qr" | "globe";
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className={styles.resultNotice}>
      <Icon name={icon} size={30} strokeWidth={1.6} />
      <h2 className={styles.resultTitle}>{title}</h2>
      {children}
    </div>
  );
}

/** 次操作一行：统一文字动作（44 命中），不出现 ghost/tint 胶囊混排。 */
function SecondaryRow({ children }: { children: ReactNode }) {
  return (
    <div className={styles.secondaryRow} data-testid="scan-result-secondary">
      {children}
    </div>
  );
}

/** 渲染结果卡片（primary 由页面 ActionBar 提供）。 */
export function ScanResultView({
  outcome,
  canWrite,
  canRestore,
  timeZone,
  onViewDetail,
  onAddToInbox,
  inboxState = "idle",
  inboxError = null,
  onMore,
  onManualInput,
  onRetryQuery,
  onBackToFind,
  onCodeCopied,
  onCodeCopyError,
  copyError = null,
}: ScanResultViewProps) {
  if (outcome.kind === "not_label") {
    return (
      <div className={styles.result} data-testid="scan-result-not-label" role="status">
        <ResultNotice icon="qr" title="这不是归位标签">
          <p className={styles.resultText}>{outcome.message}</p>
        </ResultNotice>
        <SecondaryRow>
          {onBackToFind !== undefined && (
            <LinkButton tone="neutral" onClick={onBackToFind} testId="scan-result-back-find">
              返回找物
            </LinkButton>
          )}
        </SecondaryRow>
      </div>
    );
  }

  if (outcome.kind === "error") {
    return (
      <div className={styles.result} data-testid="scan-result-error" role="alert">
        <ResultNotice icon="globe" title={outcome.error.title}>
          {outcome.error.description && <p className={styles.resultText}>{outcome.error.description}</p>}
          {outcome.error.diagnostic && <p className={styles.diagnostic}>{outcome.error.diagnostic}</p>}
        </ResultNotice>
        <SecondaryRow>
          <LinkButton tone="neutral" onClick={onManualInput} testId="scan-result-manual">
            输入标签码
          </LinkButton>
        </SecondaryRow>
      </div>
    );
  }

  const resolve = outcome.resolve;

  if (resolve.kind === "target_deleted") {
    const noun = resolve.entityType === "item" ? "物品" : "收纳盒";
    return (
      <div className={styles.result} data-testid="scan-result-deleted" role="status">
        <ResultNotice icon="trash" title={`对应${noun}在回收站`}>
          <p className={styles.resultText}>可以恢复它；恢复后位置信息会保留。也可以补打新标签。</p>
        </ResultNotice>
        {!canRestore && <p className={styles.permissionNote}>恢复需要管理员权限，可以请管理员操作。</p>}
        <SecondaryRow>
          <LinkButton tone="neutral" onClick={onManualInput} testId="scan-result-manual">
            输入标签码
          </LinkButton>
        </SecondaryRow>
      </div>
    );
  }

  if (resolve.kind === "retired") {
    return (
      <div className={styles.result} data-testid="scan-result-retired" role="status">
        <ResultNotice icon="tag" title="这个标签已停用">
          <p className={styles.resultText}>
            {retiredSentence(resolve.retiredAt, resolve.retiredReason, timeZone)}
          </p>
        </ResultNotice>
      </div>
    );
  }

  if (resolve.kind === "unknown") {
    return (
      <div className={styles.result} data-testid="scan-result-unknown" role="status">
        <ResultNotice icon="search" title="未找到该标签">
          <p className={styles.resultText}>可能不是本家庭的标签，或产生于备份恢复点之后。</p>
        </ResultNotice>
        <SecondaryRow>
          {onRetryQuery !== undefined && (
            <LinkButton tone="neutral" onClick={onRetryQuery} testId="scan-result-retry-query">
              重试查询
            </LinkButton>
          )}
        </SecondaryRow>
      </div>
    );
  }

  const isItem = resolve.entityType === "item";
  const item = resolve.item;
  const container = resolve.container;
  const title = isItem ? item?.name ?? "物品" : container?.name ?? "收纳盒";
  // 状态行只给「分类 · 生命周期状态 · 件数」：位置信息单独一行，避免同一句里塞两种语义。
  const meta = isItem
    ? [
        item?.categoryPath?.trim() || "未分类",
        itemStatusText(item?.status ?? ""),
        item ? quantityText(item.quantity, item.unit) : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : container?.itemCount !== undefined
      ? `盒内 ${container.itemCount} 件`
      : "";
  // 有柜体/格位才算已归位；服务端对无位置实体回填可读路径「待归位」不能当位置路径展示。
  const located = isItem
    ? Boolean(resolve.location.cabinetId || resolve.location.cellKey)
    : Boolean(resolve.location.cabinetId);
  // 与主操作同一目的地的「查看详情」不出现：只有已归位物品的详情页才提供额外信息。
  const showDetail = isItem && located && onViewDetail !== undefined;
  // stored（在库但无位置）：次操作给「加入待归位」（编辑权限）；成功后原地确认，不重复写。
  const showAddToInbox = isItem && !located && canWrite && onAddToInbox !== undefined;
  const addToInboxLabel =
    inboxState === "pending" ? "正在加入…" : inboxState === "done" ? "已加入待归位" : "加入待归位";

  return (
    <div className={styles.result} data-testid="scan-result-hit" role="status">
      <div className={styles.hitHero}>
        {isItem && item?.photoFileId ? (
          <img
            className={styles.hitPhoto}
            src={photoUrl(item.photoFileId)}
            alt={`${title}的照片`}
            loading="lazy"
            decoding="async"
          />
        ) : (
          <span className={styles.hitIcon} aria-hidden="true">
            <Icon name={isItem ? "box" : "layers"} size={30} strokeWidth={1.6} />
          </span>
        )}
        <div className={styles.hitBody}>
          {/* tabIndex=-1 供页面在结果到达时把焦点放在标题上，读屏先读「找到了什么」。 */}
          <h2 className={styles.hitTitle} tabIndex={-1} data-testid="scan-result-title">
            {title}
          </h2>
          {meta.length > 0 && (
            <p className={styles.hitMeta} data-testid="scan-result-meta">
              {meta}
            </p>
          )}
        </div>
      </div>

      <LocationLine located={located} path={resolve.location.path} isItem={isItem} />

      <CodeChip code={resolve.code} onCopied={onCodeCopied} onCopyError={onCodeCopyError} />
      {copyError !== null && (
        <p className={styles.inlineNoteError} role="alert" data-testid="scan-result-copy-error">
          {copyError}
        </p>
      )}

      {inboxState === "done" && (
        <p className={styles.inboxNote} role="status" data-testid="scan-result-inbox-note">
          已加入待归位；可以在待归位页为它选择位置。
        </p>
      )}
      {inboxError !== null && (
        <p className={styles.inlineNoteError} role="alert" data-testid="scan-result-inbox-error">
          {inboxError}
        </p>
      )}

      <SecondaryRow>
        {showDetail && (
          <LinkButton tone="neutral" onClick={onViewDetail} testId="scan-result-detail">
            查看详情
          </LinkButton>
        )}
        {showAddToInbox && inboxState !== "done" && (
          <LinkButton
            tone="neutral"
            onClick={onAddToInbox}
            disabled={inboxState === "pending"}
            testId="scan-result-add-inbox"
          >
            {addToInboxLabel}
          </LinkButton>
        )}
        {canWrite && onMore !== undefined && (
          <LinkButton tone="neutral" onClick={onMore} testId="scan-result-more">
            更多
          </LinkButton>
        )}
        {!canWrite && <p className={styles.permissionNote}>打印和转移标签需要编辑权限。</p>}
      </SecondaryRow>
    </div>
  );
}
