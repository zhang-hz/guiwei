/**
 * 模型详情内容：预览优先的分区信息架构（客户端 Sheet 与管理台 Dialog 共用同一份内容）。
 *
 * 职责：按重要性组织详情内容——
 * 1. 头部：模型名（页面标题级）+ 作用域/发布状态 Badge + 版本与更新时间；
 * 2. 第一区预览：五视图主槽 + 缩略图切换 + 3D 可选增强 + 测量摘要 + 「全屏预览」次级入口；
 * 3. 当前版本：发布时间/运行环境/审核状态 + 唯一主操作；
 * 4. 审核材料（管理者）：待处理候选 revision 与预览入口；
 * 5. 公开元数据：简介/分类/标签，管理者可进入编辑；
 * 6. 技术详情（折叠）：完整内容摘要可复制；危险区（折叠）：提升与删除。
 *
 * 边界：不发起写操作（动作由页面确认后调用 mutations）、不渲染浮层 chrome（对话框/Sheet 由
 * 页面用共享组件承载）、不展示工作台摘要（revision/target/run/绑定数在工作台行与 Run 面板）、
 * 不展示发布历史/审核记录/回滚/下架入口；正文不重复模型名。
 *
 * 依赖方向：`features/model-library` 的查询/视图模型 + 共享原语（Badge/Button/CardSection/
 * Chip/IconButton/MediaStage/Segmented）+ 本 feature Module CSS；禁止依赖页面/管理台壳层。
 *
 * 关键不变量：
 * - 预览固定为内容第一区；预览不可用（缺资产/运行环境不一致）时给可读原因，不渲染占位几何；
 * - 同一屏幕只有一个 primary 动作，按「待审候选 → 发布 → 生成 → 查看当前版本」顺序派生；
 * - 完整内容摘要只出现在技术详情且可复制；正文其余位置不重复 digest；
 * - 普通成员对系统模型只读：不渲染审核/发布/危险区入口。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ModelLibraryDetail, ModelRevisionSummary } from "@guiwei/shared";

import { Badge, CardSection, Chip, MediaStage, Segmented } from "../../../components/layout";
import { Button, IconButton } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { ClayScene } from "../../clay";
import detailStyles from "./ModelDetail.module.css";
import { useModelRevisionsQuery, useRevisionManifestQuery } from "../queries";
import { MetricFact } from "./model-facts";
import { useModelIrQuery } from "../model-ir";
import {
  MODEL_STATE_LABELS,
  REVIEW_STATUS_LABELS,
  SCOPE_LABELS,
  detailPrimaryAction,
  formatModelTime,
  measurementFacts,
  modelDetailState,
  modelStateTone,
  pendingCandidatesOf,
  reviewStatusTone,
  scopeTone,
  shortDigest,
  visibleModelTags,
} from "../view-model";

/** 五视图中文名（评分顺序与 manifest.previews 一致）。 */
const VIEW_LABELS: Readonly<Record<string, string>> = {
  hero: "主视图",
  front: "正视",
  right: "右视",
  back: "后视",
  left: "左视",
};

/** 详情内容属性。 */
export interface ModelDetailPanelProps {
  /** 模型详情（页面已预取）。 */
  readonly detail: ModelLibraryDetail;
  /** 当前 RuntimeProfile（管理员可见；成员传 null 表示未知）。 */
  readonly activeProfile: string | null;
  /** 当前是否管理员（控制提升/系统模型治理入口）。 */
  readonly admin: boolean;
  /** 当前是否具备写权限（viewer 只读）。 */
  readonly canWrite: boolean;
  /** 打开精确 revision 预览（「全屏预览」与候选预览共用）。 */
  readonly onOpenRevision: (contentDigest: string) => void;
  /** 生成新版本（创建 target）。 */
  readonly onGenerate: () => void;
  /** 编辑公开元数据。 */
  readonly onEditMetadata: () => void;
  /** 删除模型（页面二次确认）。 */
  readonly onDelete: () => void;
  /** 提升为系统作用域（页面二次确认）。 */
  readonly onPromote: () => void;
  /** 预览并确认候选（家庭模型）。 */
  readonly onPreviewConfirm: (contentDigest: string) => void;
  /** 发布已通过审核的候选（系统模型）。 */
  readonly onPublish: (contentDigest: string) => void;
  /**
   * @deprecated 候选预览统一走 {@link ModelDetailPanelProps.onOpenRevision}；
   * 参数保留仅为兼容既有页面调用，不参与渲染。页面重写时删除。
   */
  readonly onReviewCandidate?: (contentDigest: string) => void;
  /** 动作锚点前缀（管理台传 `admin-model`；缺省为 `model`）。 */
  readonly testIdPrefix?: string;
  /**
   * 承载表面：管理台居中 Dialog 用 `dialog`（宽屏左右双栏、预览粘性固定）；
   * 客户端全屏 Sheet 用 `sheet`（单列、预览置顶）。内容与动作完全同构。
   */
  readonly surface?: "dialog" | "sheet";
}

/** 完整内容摘要：只在技术详情展示，可复制到剪贴板。 */
function DigestCopy({ digest, testIdPrefix }: { digest: string; testIdPrefix: string }) {
  const [copied, setCopied] = useState(false);

  /** 复制完整摘要；剪贴板被拒绝时保持可选中文本，不弹错。 */
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(digest);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 浏览器拒绝剪贴板权限时用户仍可手动选中文本；这里不打断阅读。
    }
  };

  return (
    <span className={detailStyles.technicalLine}>
      <code className={detailStyles.digestValue}>{digest}</code>
      <IconButton
        label={copied ? "内容摘要已复制" : "复制内容摘要"}
        icon={copied ? "check" : "copy"}
        size="sm"
        tone="ghost"
        testId={`${testIdPrefix}-digest-copy`}
        onClick={() => void copy()}
      />
    </span>
  );
}

/** 预览区属性。 */
interface ModelDetailPreviewProps {
  readonly modelId: string;
  /** 当前发布 revision 的内容摘要。 */
  readonly contentDigest: string;
  /** 当前版本不可用原因；可用时 null。 */
  readonly unavailableReason: string | null;
  readonly onOpenFullPreview: () => void;
  readonly testIdPrefix: string;
}

/** 3D 首帧等待上限：iOS/WebKit 偶发不触发 demand 首帧，超时即给可见兜底。 */
const THREE_READY_TIMEOUT_MS = 4000;

/** 3D 失败原因归一：只保留可操作分类，不向用户暴露内部异常文本。 */
function describePreview3dError(error: Error): string {
  if (/超时|timeout/iu.test(error.message)) {
    return "3D 渲染超时（4 秒内未完成首帧）";
  }
  if (/webgl|context|gpu|渲染上下文/iu.test(error.message)) {
    return "当前设备无法创建 3D 渲染上下文（WebGL 不可用）";
  }
  return "3D 内容初始化失败";
}

/**
 * 详情第一区：五视图主槽 + 缩略图切换 + 3D 增强 + 测量摘要。
 *
 * @param props 见 {@link ModelDetailPreviewProps}。
 * @returns 固定 4:3 的预览区；加载/失败/不可用均给出可读说明。
 */
function ModelDetailPreview({
  modelId,
  contentDigest,
  unavailableReason,
  onOpenFullPreview,
  testIdPrefix,
}: ModelDetailPreviewProps) {
  const manifestQuery = useRevisionManifestQuery(modelId, contentDigest);
  const [mode, setMode] = useState<"views" | "3d">("views");
  const [viewIndex, setViewIndex] = useState(0);
  /** 3D 渲染状态：失败时替换为可见文案与返回入口，绝不留下空白画布。 */
  const [threeState, setThreeState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [threeReason, setThreeReason] = useState<string | null>(null);
  const threeReadyRef = useRef(false);
  const manifest = manifestQuery.data;
  const irQuery = useModelIrQuery(mode === "3d" ? (manifest?.ir.contentUrl ?? null) : null);
  const previews = manifest?.previews ?? [];
  const activeIndex = previews.length === 0 ? 0 : Math.min(viewIndex, previews.length - 1);
  const activePreview = previews[activeIndex];
  const measurements = manifest === undefined ? [] : measurementFacts(manifest.measurements);

  const handleThreeReady = useCallback(() => {
    threeReadyRef.current = true;
    setThreeState("ready");
    setThreeReason(null);
  }, []);

  const handleThreeError = useCallback((error: Error) => {
    threeReadyRef.current = false;
    setThreeState("failed");
    setThreeReason(describePreview3dError(error));
  }, []);

  // 切到 3D 或有 IR 时启动 4s 首帧计时；超时回落失败态并保留五视图入口。
  useEffect(() => {
    if (mode !== "3d") {
      threeReadyRef.current = false;
      setThreeState("idle");
      setThreeReason(null);
      return;
    }
    if (irQuery.data === undefined) return;
    threeReadyRef.current = false;
    setThreeState("loading");
    setThreeReason(null);
    const timer = window.setTimeout(() => {
      if (threeReadyRef.current) return;
      setThreeState("failed");
      setThreeReason("3D 渲染超时（4 秒内未完成首帧）");
    }, THREE_READY_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [irQuery.data, mode]);

  return (
    <>
      {unavailableReason !== null && (
        <div
          className={`${detailStyles.notice} ${detailStyles.noticeError}`}
          role="alert"
          data-testid="model-unavailable"
        >
          <span className={detailStyles.noticeTitle}>当前版本不可用</span>
          <p className={detailStyles.noticeBody}>{unavailableReason}</p>
        </div>
      )}
      {manifestQuery.isLoading ? (
        <div className={detailStyles.previewSkeleton} aria-busy="true" data-testid={`${testIdPrefix}-preview-loading`}>
          正在加载预览…
        </div>
      ) : manifestQuery.isError || manifest === undefined ? (
        <div className={detailStyles.notice} role="alert" data-testid={`${testIdPrefix}-preview-error`}>
          <span className={detailStyles.noticeTitle}>预览读取失败</span>
          <p className={detailStyles.noticeBody}>可以重试；已加载的详情信息不会丢失。</p>
          <div className={detailStyles.actions}>
            <Button variant="secondary" size="sm" onClick={() => void manifestQuery.refetch()}>
              重试
            </Button>
          </div>
        </div>
      ) : (
        <>
          <MediaStage ratio="4 / 3" testId={`${testIdPrefix}-preview-stage`}>
            {mode === "3d" ? (
              irQuery.isLoading ? (
                <div className={detailStyles.previewSkeleton} aria-busy="true">
                  正在加载 3D 内容…
                </div>
              ) : irQuery.isError || irQuery.data === undefined ? (
                <div
                  className={detailStyles.stageFallback}
                  role="alert"
                  data-testid={`${testIdPrefix}-preview-3d-error`}
                >
                  <span className={detailStyles.noticeTitle}>3D 预览不可用</span>
                  <p className={detailStyles.noticeBody}>
                    {`${
                      irQuery.error instanceof Error ? irQuery.error.message : "内容无法读取"
                    }；可切回五视图查看。`}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    testId={`${testIdPrefix}-preview-3d-back`}
                    onClick={() => setMode("views")}
                  >
                    切回五视图
                  </Button>
                </div>
              ) : threeState === "failed" ? (
                <div
                  className={detailStyles.stageFallback}
                  role="alert"
                  data-testid={`${testIdPrefix}-preview-3d-error`}
                >
                  <span className={detailStyles.noticeTitle}>3D 预览不可用</span>
                  <p className={detailStyles.noticeBody}>
                    {`${threeReason ?? "3D 内容初始化失败"}；可切回五视图查看。`}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    testId={`${testIdPrefix}-preview-3d-back`}
                    onClick={() => setMode("views")}
                  >
                    切回五视图
                  </Button>
                </div>
              ) : (
                <div className={detailStyles.stageCanvas} data-testid={`${testIdPrefix}-preview-3d-canvas`}>
                  <ClayScene
                    ir={irQuery.data}
                    preset="technical"
                    interactive
                    frameloop="always"
                    readyTimeoutMs={THREE_READY_TIMEOUT_MS}
                    onReady={handleThreeReady}
                    onError={handleThreeError}
                  />
                  {threeState !== "ready" && (
                    <div className={detailStyles.stageOverlay} aria-busy="true">
                      正在加载 3D 预览…
                    </div>
                  )}
                </div>
              )
            ) : activePreview === undefined ? (
              <div className={detailStyles.stageFallback}>该版本没有可展示的预览图</div>
            ) : (
              <img
                className={detailStyles.stageImage}
                src={activePreview.contentUrl}
                alt={`${VIEW_LABELS[activePreview.view] ?? activePreview.view}预览`}
                decoding="async"
              />
            )}
          </MediaStage>

          {mode === "views" && previews.length > 0 && (
            <div className={detailStyles.thumbs} role="group" aria-label="选择预览视图">
              {previews.map((preview, index) => {
                const label = VIEW_LABELS[preview.view] ?? preview.view;
                /** 缩略图是同一模型的视图切换（非页面页签），点击与键盘等价。 */
                const activate = () => setViewIndex(index);
                return (
                  <div
                    key={`${preview.view}-${preview.assetDigest}`}
                    className={detailStyles.thumb}
                    role="button"
                    tabIndex={0}
                    aria-pressed={index === activeIndex}
                    aria-label={`查看${label}`}
                    data-testid={`${testIdPrefix}-preview-thumb-${preview.view}`}
                    onClick={activate}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      activate();
                    }}
                  >
                    <img className={detailStyles.thumbImage} src={preview.contentUrl} alt="" loading="lazy" />
                    <span className={detailStyles.thumbLabel}>{label}</span>
                  </div>
                );
              })}
            </div>
          )}

          <div className={detailStyles.previewBar}>
            <Segmented
              options={[
                { value: "views", label: "五视图" },
                { value: "3d", label: "3D" },
              ]}
              value={mode}
              onChange={setMode}
              ariaLabel="预览方式"
              testIdPrefix={`${testIdPrefix}-preview-mode`}
            />
            <div className={detailStyles.previewMeta}>
              <span>{measurements.length > 0 ? measurements.join(" · ") : "尺寸未记录"}</span>
              <Button
                variant="ghost"
                size="sm"
                testId={`${testIdPrefix}-full-preview`}
                onClick={onOpenFullPreview}
              >
                全屏预览
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  );
}

/** 审核状态文案回退：当前指针必然 approved，revision 列表未加载时按已发布处理。 */
function revisionReviewOf(
  revisions: readonly ModelRevisionSummary[],
  contentDigest: string,
): ModelRevisionSummary["reviewStatus"] {
  return revisions.find((revision) => revision.contentDigest === contentDigest)?.reviewStatus ?? "approved";
}

/** 模型详情内容（客户端 Sheet / 管理台 Dialog 共用）。 */
export function ModelDetailPanel({
  detail,
  activeProfile,
  admin,
  canWrite,
  onOpenRevision,
  onGenerate,
  onEditMetadata,
  onDelete,
  onPromote,
  onPreviewConfirm,
  onPublish,
  testIdPrefix = "model",
  surface = "sheet",
}: ModelDetailPanelProps) {
  const manageable = detail.manageable && canWrite;
  const current = detail.currentRevision;
  const state = modelDetailState(detail, activeProfile);
  const revisionsQuery = useModelRevisionsQuery(detail.id, manageable);
  const revisions = revisionsQuery.data?.items ?? [];
  const { pending, approved } = pendingCandidatesOf(revisions);
  const candidates = revisions.filter(
    (revision) =>
      !revision.published &&
      (revision.reviewStatus === "pending" || revision.reviewStatus === "approved"),
  );
  const visibleTags = visibleModelTags(detail.category, detail.tags, detail.scope);
  const primary = detailPrimaryAction(detail, pending, approved, manageable);
  const canPromote = admin && detail.scope === "family" && current !== null;

  /** 主操作分派：家庭待审候选直接进入确认，系统候选进入全屏预览审核，其余按派生动作执行。 */
  const runPrimary = () => {
    if (primary === null) return;
    if (primary.kind === "generate") {
      onGenerate();
      return;
    }
    if (primary.kind === "view") {
      onOpenRevision(primary.contentDigest);
      return;
    }
    if (primary.kind === "review") {
      if (detail.scope === "family") {
        onPreviewConfirm(primary.contentDigest);
      } else {
        onOpenRevision(primary.contentDigest);
      }
      return;
    }
    onPublish(primary.contentDigest);
  };

  return (
    <div
      className={detailStyles.root}
      data-testid={`${testIdPrefix}-detail`}
      data-surface={surface}
    >
      <div className={detailStyles.header}>
        <div
          className={detailStyles.title}
          role="heading"
          aria-level={2}
          data-testid={`${testIdPrefix}-detail-name`}
        >
          {detail.name}
        </div>
        <div className={detailStyles.headerMeta}>
          <Badge tone={scopeTone(detail.scope)}>{SCOPE_LABELS[detail.scope]}</Badge>
          <Badge tone={modelStateTone(state.status)}>{MODEL_STATE_LABELS[state.status]}</Badge>
          <span>v{detail.version}</span>
          <span>更新 {formatModelTime(detail.updatedAt)}</span>
        </div>
      </div>

      <div className={detailStyles.layout}>
        <section className={detailStyles.previewColumn} aria-label="模型预览">
          {current === null ? (
            <div className={detailStyles.previewSkeleton} data-testid={`${testIdPrefix}-preview-empty`}>
              <Icon name="cube" size={28} strokeWidth={1.8} />
              <span>尚未发布；生成并发布后，可在这里预览当前版本</span>
            </div>
          ) : (
            <ModelDetailPreview
              modelId={detail.id}
              contentDigest={current.contentDigest}
              unavailableReason={state.unavailableReason}
              onOpenFullPreview={() => onOpenRevision(current.contentDigest)}
              testIdPrefix={testIdPrefix}
            />
          )}
        </section>

        <div className={detailStyles.infoColumn}>
          <CardSection
            title="当前版本"
            variant="panel"
            density="compact"
            testId={`${testIdPrefix}-current`}
          >
            {current === null ? (
              <p className={detailStyles.noticeBody} data-testid="model-draft-notice">
                尚未发布。生成完成后，当前版本会出现在目录与物品绑定中。
              </p>
            ) : (
              <div className={detailStyles.factGrid}>
                <MetricFact label="发布时间" value={formatModelTime(current.publishedAt)} />
                <MetricFact label="运行环境" value={current.runtimeProfile} />
                <MetricFact
                  label="审核状态"
                  value={
                    <Badge tone={reviewStatusTone(revisionReviewOf(revisions, current.contentDigest))}>
                      {REVIEW_STATUS_LABELS[revisionReviewOf(revisions, current.contentDigest)]}
                    </Badge>
                  }
                />
              </div>
            )}
            <div className={detailStyles.actions}>
              {primary !== null && (
                <Button
                  variant="primary"
                  size="sm"
                  testId={`${testIdPrefix}-primary`}
                  onClick={runPrimary}
                >
                  {primary.label}
                </Button>
              )}
              {manageable && primary?.kind !== "generate" && (
                <Button variant="secondary" size="sm" onClick={onGenerate}>
                  生成新版本
                </Button>
              )}
            </div>
          </CardSection>

          {manageable && (
            <CardSection
              title="审核材料"
              hint={detail.scope === "family" ? "确认即发布" : "先审核，再发布"}
              variant="panel"
              density="compact"
              testId={`${testIdPrefix}-candidates`}
            >
              {revisionsQuery.isLoading ? (
                <p className={detailStyles.noticeBody} aria-busy="true">
                  正在读取候选内容…
                </p>
              ) : revisionsQuery.isError ? (
                <p className={detailStyles.noticeBody} role="alert">
                  候选内容读取失败；可以稍后重试。
                </p>
              ) : candidates.length === 0 ? (
                <p className={detailStyles.noticeBody}>没有待处理的候选内容。</p>
              ) : (
                <ul className={detailStyles.candidateList}>
                  {candidates.map((revision) => (
                    <li
                      key={revision.contentDigest}
                      className={detailStyles.candidateItem}
                      data-testid={`model-candidate-${revision.contentDigest}`}
                    >
                      <Badge tone={reviewStatusTone(revision.reviewStatus)}>
                        {REVIEW_STATUS_LABELS[revision.reviewStatus]}
                      </Badge>
                      <span>候选 {shortDigest(revision.contentDigest)}</span>
                      <span>登记 {formatModelTime(revision.createdAt)}</span>
                      <Button
                        variant="secondary"
                        size="sm"
                        testId={`${testIdPrefix}-candidate-preview-${revision.contentDigest.slice(7, 15)}`}
                        onClick={() => onOpenRevision(revision.contentDigest)}
                      >
                        预览
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </CardSection>
          )}

          <CardSection
            title="公开元数据"
            variant="panel"
            density="compact"
            testId={`${testIdPrefix}-metadata`}
            action={
              manageable ? (
                <Button
                  variant="secondary"
                  size="sm"
                  testId={`${testIdPrefix}-edit-metadata`}
                  onClick={onEditMetadata}
                >
                  编辑
                </Button>
              ) : undefined
            }
          >
            <p className={detailStyles.description}>{detail.description ?? "暂无简介。"}</p>
            <div className={detailStyles.factGrid}>
              <MetricFact
                label="分类"
                value={
                  detail.category === null ? (
                    <span className={detailStyles.readonlyNote}>未分类</span>
                  ) : (
                    <Chip
                      readOnly
                      title={detail.category}
                      testId={`${testIdPrefix}-category`}
                    >
                      {detail.category}
                    </Chip>
                  )
                }
              />
              <MetricFact
                label="标签"
                value={
                  visibleTags.length === 0 ? (
                    "未添加标签"
                  ) : (
                    <span className={detailStyles.tagList}>
                      {visibleTags.map((tag) => (
                        <Chip key={tag} readOnly title={tag}>
                          {tag}
                        </Chip>
                      ))}
                    </span>
                  )
                }
              />
            </div>
          </CardSection>

          {!manageable && (
            <p className={detailStyles.readonlyNote}>
              {detail.scope === "system"
                ? "系统模型由管理员维护；你可以浏览当前版本并用于物品绑定。"
                : "只读角色可以浏览当前版本，不能修改模型或进入工作台。"}
            </p>
          )}

          <CardSection
            title="技术详情"
            variant="panel"
            density="compact"
            collapsible
            defaultOpen={false}
            summary={current === null ? "尚未发布" : "版本内容摘要"}
            testId={`${testIdPrefix}-technical`}
          >
            {current === null ? (
              <p className={detailStyles.noticeBody}>尚未发布，没有可复制的内容摘要。</p>
            ) : (
              <div className={detailStyles.technicalList}>
                <div className={detailStyles.technicalLine}>
                  <span>内容摘要</span>
                  <DigestCopy digest={current.contentDigest} testIdPrefix={testIdPrefix} />
                </div>
                <span className={detailStyles.technicalLine}>
                  运行环境 <span className={detailStyles.factValue}>{current.runtimeProfile}</span>
                </span>
                <span className={detailStyles.technicalLine}>
                  发布时间 <span className={detailStyles.factValue}>{formatModelTime(current.publishedAt)}</span>
                </span>
              </div>
            )}
          </CardSection>

          {manageable && (
            <CardSection
              title="危险区"
              variant="panel"
              density="compact"
              collapsible
              defaultOpen={false}
              summary="提升与删除"
              testId={`${testIdPrefix}-danger`}
            >
              <p className={detailStyles.dangerText}>
                提升会把家庭模型原地变为系统模型，可见范围扩大且不可撤销；删除是永久删除，需要先解除物品绑定并结束所有生成。
              </p>
              <div className={detailStyles.actions}>
                {canPromote && (
                  <Button
                    variant="secondary"
                    size="sm"
                    testId={`${testIdPrefix}-promote`}
                    onClick={onPromote}
                  >
                    提升为系统模型
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="sm"
                  testId={`${testIdPrefix}-delete`}
                  onClick={onDelete}
                >
                  删除模型
                </Button>
              </div>
            </CardSection>
          )}
        </div>
      </div>
    </div>
  );
}
