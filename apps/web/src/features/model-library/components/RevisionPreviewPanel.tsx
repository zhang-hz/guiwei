/**
 * revision 预览面板：精确 revision 的五视图、测量、版本向量、RuntimeProfile、评价证据与审核动作。
 *
 * 职责：渲染 `ModelRevisionManifest`；管理者可见审核状态/备注与动作（审核通过/驳回、发布、
 * 家庭预览确认）；普通成员只读当前版本。3D 入口在 IR 可读时提供，失败回退五视图并说明原因。
 *
 * 边界：不发起写操作（动作回调由页面在确认后执行）、不展示 Source/工作内容、不渲染 revision
 * 历史列表；预览不存在/不可见时显示明确错误与返回。
 *
 * 依赖方向：`features/clay`（ClayScene）、`features/model-library` 的查询与视图模型、
 * 共享原语与组件 CSS Module；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：
 * - 五视图是主视图；3D 只是可选增强，不作为唯一入口；
 * - 内容不可用（缺资产/IR 非法/profile 不可判定）时显示明确原因，不回退其他 revision；
 * - 审核动作只在管理者且状态允许时出现；审核不发布，发布单独校验门禁。
 */
import { useState } from "react";
import type { ModelLibraryScope, ModelRevisionManifest, ModelReviewStatus } from "@guiwei/shared";

import { Badge, CardSection, SectionHeader, Stack } from "../../../components/layout";
import { Textarea } from "../../../components/fields";
import { Button } from "../../../components/ui";
import { ClayScene } from "../../clay";
import styles from "./ModelLibrary.module.css";
import { useModelIrQuery } from "../model-ir";
import {
  REVIEW_STATUS_LABELS,
  formatModelTime,
  measurementFacts,
  reviewStatusTone,
  shortDigest,
} from "../view-model";
import { DigestLabel, MetricFact } from "./model-facts";

/** 视图顺序与中文名（hero 为主视图）。 */
const VIEW_LABELS: Readonly<Record<string, string>> = {
  hero: "主视图",
  front: "正视",
  right: "右视",
  back: "后视",
  left: "左视",
};

/** 审核动作（页面确认后执行）。 */
export interface RevisionReviewAction {
  readonly decision: "approved" | "rejected";
  readonly note: string | null;
}

/** 预览面板属性。 */
export interface RevisionPreviewPanelProps {
  readonly manifest: ModelRevisionManifest;
  readonly scope: ModelLibraryScope;
  /** 当前是否管理者（审核字段与动作）；普通成员只读。 */
  readonly manageable: boolean;
  /** 当前是否管理员（系统模型审核；家庭模型成员可预览确认）。 */
  readonly admin: boolean;
  /** 当前 RuntimeProfile（管理员；成员为 null）。 */
  readonly activeProfile: string | null;
  /** 审核通过/驳回（系统模型；管理员）。 */
  readonly onReview: (action: RevisionReviewAction) => void;
  /** 发布已通过审核的 revision（发布门禁由服务端校验）。 */
  readonly onPublish: () => void;
  /** 家庭模型预览确认（同事务发布并绑定关联物品）。 */
  readonly onPreviewConfirm: () => void;
  /** 动作是否提交中（禁用按钮）。 */
  readonly pending: boolean;
  /** 最近一次动作失败的可读原因。 */
  readonly actionError: string | null;
  /** 动作锚点前缀（管理台传 `admin-model`；缺省为 `model`）。 */
  readonly testIdPrefix?: string;
}

/** 视图切换：五视图或 3D。 */
type PreviewMode = "views" | "3d";

/** revision 预览面板。 */
export function RevisionPreviewPanel({
  manifest,
  scope,
  manageable,
  admin,
  activeProfile,
  onReview,
  onPublish,
  onPreviewConfirm,
  pending,
  actionError,
  testIdPrefix = "model",
}: RevisionPreviewPanelProps) {
  const [mode, setMode] = useState<PreviewMode>("views");
  const [note, setNote] = useState("");
  const irQuery = useModelIrQuery(mode === "3d" ? manifest.ir.contentUrl : null);
  const reviewStatus: ModelReviewStatus = manifest.review?.status ?? (manifest.published ? "approved" : "pending");
  const measurement = measurementFacts(manifest.measurements);
  const profileMismatch =
    activeProfile !== null && manifest.runtimeProfile !== activeProfile;
  const canReview = manageable && admin && scope === "system" && reviewStatus === "pending";
  const canPublish = manageable && admin && scope === "system" && reviewStatus === "approved" && !manifest.published;
  const canPreviewConfirm = manageable && scope === "family" && reviewStatus === "pending";

  return (
    <div className={styles.detailStack}>
      <SectionHeader title="内容预览" />
      <div className={styles.detailHead}>
        <Badge tone={reviewStatusTone(reviewStatus)}>{manifest.published ? "当前版本" : "候选 revision"}</Badge>
      </div>
      <div className={styles.detailMeta}>
        <DigestLabel digest={manifest.contentDigest} />
        <span>RuntimeProfile {manifest.runtimeProfile}</span>
        {manifest.review?.reviewedAt && <span>审核 {formatModelTime(manifest.review.reviewedAt)}</span>}
      </div>
      {(profileMismatch || manifest.previews.length === 0) && (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert" data-testid="revision-unavailable">
          <span className={styles.noticeTitle}>内容不可用</span>
          <p className={styles.noticeBody}>
            {profileMismatch
              ? `该 revision 属于 RuntimeProfile ${manifest.runtimeProfile}，与当前运行环境不一致。`
              : "该 revision 缺少预览资产，无法展示内容。"}
          </p>
        </div>
      )}

      <div className={styles.detailActions} role="group" aria-label="预览方式">
        <Button
          variant={mode === "views" ? "primary" : "secondary"}
          size="sm"
          ariaPressed={mode === "views"}
          onClick={() => setMode("views")}
        >
          五视图
        </Button>
        <Button
          variant={mode === "3d" ? "primary" : "secondary"}
          size="sm"
          ariaPressed={mode === "3d"}
          onClick={() => setMode("3d")}
        >
          3D 预览
        </Button>
      </div>

      {mode === "views" ? (
        <div className={styles.previewGrid} data-testid="revision-previews">
          {manifest.previews.map((preview, index) => (
            <figure
              key={`${preview.view}-${preview.assetDigest}`}
              className={index === 0 ? `${styles.previewFrame} ${styles.previewPrimary}` : styles.previewFrame}
            >
              <img
                className={styles.previewImage}
                src={preview.contentUrl}
                alt={`${VIEW_LABELS[preview.view] ?? preview.view}预览`}
                loading="lazy"
              />
              <figcaption className={styles.previewLabel}>
                {VIEW_LABELS[preview.view] ?? preview.view}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <div className={styles.previewStack}>
          {irQuery.isError ? (
            <div className={styles.notice} role="alert" data-testid="revision-3d-unavailable">
              <span className={styles.noticeTitle}>3D 预览不可用</span>
              <p className={styles.noticeBody}>
                {irQuery.error instanceof Error ? irQuery.error.message : "IR 资产无法读取"}；五视图仍可查看。
              </p>
            </div>
          ) : irQuery.data === undefined ? (
            <div className={styles.notice} aria-busy="true">
              <span className={styles.noticeBody}>正在加载 3D 内容…</span>
            </div>
          ) : (
            <div className={styles.previewViewer} data-testid="revision-3d">
              <ClayScene ir={irQuery.data} preset="technical" interactive />
            </div>
          )}
        </div>
      )}

      <CardSection title="内容摘要" variant="panel" density="compact">
        <div className={styles.factGrid}>
          {measurement.map((fact) => (
            <MetricFact key={fact} label="测量" value={fact} />
          ))}
          <MetricFact label="IR 资产" value={shortDigest(manifest.ir.assetDigest)} />
          <MetricFact label="预览资产" value={`${manifest.previews.length} 张`} />
          <MetricFact label="评价证据" value={`${manifest.evidence.assetDigests.length} 项`} />
          <MetricFact label="内容版本向量" value={Object.keys(manifest.versionVector).length > 0 ? "已记录" : "—"} />
        </div>
        {Object.keys(manifest.versionVector).length > 0 && (
          <Stack gap="tight">
            {Object.entries(manifest.versionVector).map(([key, value]) => (
              <span key={key} className={styles.noticeBody}>
                {key}：{String(value)}
              </span>
            ))}
          </Stack>
        )}
      </CardSection>

      {manageable && manifest.review !== undefined && (
        <CardSection title="审核当前状态" variant="panel" density="compact">
          <div className={styles.detailMeta}>
            <Badge tone={reviewStatusTone(reviewStatus)}>{REVIEW_STATUS_LABELS[reviewStatus]}</Badge>
            {manifest.review.note && <span className={styles.noticeBody}>{manifest.review.note}</span>}
          </div>
          {canReview && (
            <Stack gap="field">
              <Textarea
                label="审核备注"
                value={note}
                onChange={setNote}
                rows={2}
                maxLength={2000}
                hint="可选；说明通过或拒绝的原因"
                placeholder="说明通过或拒绝的原因"
              />
              <div className={styles.detailActions}>
                <Button
                  variant="primary"
                  size="sm"
                  testId={`${testIdPrefix}-review`}
                  disabled={pending}
                  onClick={() => onReview({ decision: "approved", note: note.trim() || null })}
                >
                  审核通过
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  testId={`${testIdPrefix}-review-reject`}
                  disabled={pending}
                  onClick={() => onReview({ decision: "rejected", note: note.trim() || null })}
                >
                  审核拒绝
                </Button>
              </div>
            </Stack>
          )}
          {canPublish && (
            <div className={styles.detailActions}>
              <Button
                variant="primary"
                size="sm"
                testId={`${testIdPrefix}-publish`}
                disabled={pending}
                onClick={onPublish}
              >
                发布当前版本
              </Button>
            </div>
          )}
          {canPreviewConfirm && (
            <div className={styles.detailActions}>
              <Button
                variant="primary"
                size="sm"
                testId={`${testIdPrefix}-confirm`}
                disabled={pending}
                onClick={onPreviewConfirm}
              >
                确认并发布
              </Button>
              <span className={styles.formHint}>确认后立即发布，并同步更新关联物品使用的内容。</span>
            </div>
          )}
          {scope === "family" && !canPreviewConfirm && reviewStatus === "approved" && !manifest.published && (
            <div className={styles.detailActions}>
              <Button variant="secondary" size="sm" disabled={pending} onClick={onPublish}>
                发布已通过的候选
              </Button>
            </div>
          )}
        </CardSection>
      )}

      {actionError && (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert" data-testid="revision-action-error">
          <span className={styles.noticeTitle}>操作没有完成</span>
          <p className={styles.noticeBody}>{actionError}</p>
        </div>
      )}
    </div>
  );
}
