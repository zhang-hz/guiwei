/**
 * LabelsSheet：单件标签核心界面（物品/收纳盒详情与扫码结果共用）。
 *
 * 职责：预览 → 选择模板/位置模式 → 后台预生成 PDF → 单击「打印标签」调用系统分享
 * （浏览器不支持分享文件时降级下载同一 PDF）→ 成功后写打印记录 → 贴好确认；
 * 更多入口：模板管理、打印记录、转移标签、停用并换新码；位置打印选项只作用于本次预览/打印。
 *
 * 反馈：写/复制结果用 Sheet 内行内说明（成功 notice / 失败 error），不弹全局 Toast 压浮层。
 * 边界：
 * - 预览/预生成 PDF/批量生成是纯读：本组件只在真实分享/下载/贴好成功后调用 `POST /label-prints`；
 * - 准备完成前主按钮禁用；点击时在同一用户手势链内同步构造 PDF File 并调用系统分享；
 * - 分享取消（AbortError）不写记录、不弹错误；其它分享失败给可见重试且不降级为下载；
 * - 浏览器明确不支持分享文件时降级下载同一 PDF，并写 `exported + label_pdf`；
 * - 离线不请求预览与 PDF、不伪造纸面，禁用打印并解释；
 * - viewer 不打开本 Sheet（入口处已按角色禁用），本组件仍对 !canWrite 给出说明。
 * - 切换模板或位置模式时旧已准备字节作废；分享/记录沿用生成字节时的码、模板与位置模式快照。
 *
 * 依赖方向：features/labels → features/codes（读实体行/错误映射）+ DataSource（经 mutations
 * 与预生成 hook）。
 */
import { useMemo, useState } from "react";
import type { LabelEntityType, LabelRenderDownload } from "../../../data/datasource/types";

import { useOnlineStatus } from "../../../data/query/use-online-status";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { Sheet } from "../../../components/layout/Sheet";
import { ActionBar } from "../../../components/layout/ActionBar";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { Icon } from "../../../lib/icons";
import { useEntityLabelQuery } from "../../codes/queries";
import { useIssueCodeMutation } from "../../codes/mutations";
import { describeLabelError, entityLabelCaption, labelErrorText } from "../../codes/model";
import { TransferSheet } from "../../codes/components/TransferSheet";
import { RetireCodeDialog } from "../../codes/components/RetireCodeDialog";
import type { LabelLocationPrint } from "@guiwei/shared";
import {
  canShareFiles,
  downloadFile,
  saveBlob,
  shareFiles,
  type ShareOutcome,
} from "../file-actions";
import { useLabelPreview, useLabelTemplatesQuery } from "../queries";
import { useCreateLabelPrintMutation } from "../mutations";
import {
  LABEL_LOCATION_PRINT_DEFAULT,
  mediaHints,
  resolveDefaultTemplate,
  templateSourceText,
  templateSummary,
} from "../model";
import { LabelLocationPrintControl } from "./LabelLocationPrintControl";
import { LabelPaperPreview } from "./LabelPaperPreview";
import { PrintCheckList } from "./PrintCheckList";
import { usePreparedLabelPdf, type PreparedLabelPdf } from "./usePreparedLabelPdf";
import styles from "./labels-sheets.module.css";
import feedbackStyles from "./labels-feedback.module.css";
import { Button, ChipButton, RowButton } from "../../../components/ui";

/** 单件标签上下文（物品/收纳盒/扫码结果同源）。 */
export interface LabelSheetContext {
  entityType: LabelEntityType;
  entityId: string;
  entityName: string;
  locationShort?: string | null;
}

export interface LabelsSheetProps {
  open: boolean;
  context: LabelSheetContext | null;
  canWrite: boolean;
  onClose: () => void;
  /** 数据变更后通知父级（转移/换码/记录写入）。 */
  onChanged?: () => void;
}

/** 渲染单件标签 Sheet。 */
export function LabelsSheet({ open, context, canWrite, onClose, onChanged }: LabelsSheetProps) {
  const navigate = usePlatformNavigate();
  const online = useOnlineStatus();
  const rowQuery = useEntityLabelQuery(context?.entityType ?? "item", context?.entityId);
  const row = rowQuery.data?.items[0];
  const templates = useLabelTemplatesQuery(context?.entityType);
  const printMutation = useCreateLabelPrintMutation();
  const issue = useIssueCodeMutation();

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  /** 位置打印模式：只影响本次预览/打印，不写入模板与实体。 */
  const [locationPrint, setLocationPrint] = useState<LabelLocationPrint>(LABEL_LOCATION_PRINT_DEFAULT);
  const [busy, setBusy] = useState<"share" | "record" | "issue" | null>(null);
  /** 切换模板/位置模式后的可见提示。 */
  const [noticeText, setNoticeText] = useState<string | null>(null);
  /**
   * 409 `LABEL_RENDER_KEY_STALE` 的恢复出口：旧字节已不可记录/分享，界面给「重新生成」
   * 按钮按当前输入重新预生成，不能只能关掉重开。
   */
  const [regenerateNeeded, setRegenerateNeeded] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [stuckOpen, setStuckOpen] = useState(false);
  /**
   * 子层（转移/停用换码）：同一时刻只显示一层，先关当前再开下一层，
   * 不在标签 Sheet 上叠第二层 Sheet（见 `docs/design/pages/label-sheet.md` 叠层规则）。
   */
  const [overlay, setOverlay] = useState<"transfer" | "retire" | null>(null);
  const [transferDone, setTransferDone] = useState(false);
  /**
   * 转移/停用打开时的码快照：转移成功后源码会变 retired，
   * 若渲染条件继续依赖实时 `activeCode`，成功页会在数据刷新后立刻消失。
   */
  const [transferCode, setTransferCode] = useState<{ id: string; code: string } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const template = useMemo(() => {
    const list = templates.data?.items ?? [];
    return (
      list.find((item) => item.id === selectedTemplateId) ??
      resolveDefaultTemplate(list, context?.entityType ?? "item")
    );
  }, [templates.data, selectedTemplateId, context?.entityType]);

  const activeCode = row?.code?.state === "active" ? row.code : null;
  const canPreview = Boolean(activeCode) && canWrite && online;
  /**
   * 预生成条件：Sheet 打开、可写且在线、有活动码、模板列表已结束加载（失败时按服务端
   * 默认模板生成）。模板未加载前不请求，避免先按默认模板生成再被真实默认模板作废。
   */
  const templateReady = !templates.isPending;
  const preparedHandle = usePreparedLabelPdf({
    codeId: activeCode?.id ?? null,
    ...(template ? { templateId: template.id } : {}),
    locationPrint,
    enabled: open && canPreview && templateReady,
  });
  const prepared = preparedHandle.prepared;
  const preparing = preparedHandle.preparing;
  const prepareError = preparedHandle.errorText;
  const previewInput = canPreview
    ? {
        templateId: template?.id,
        kind: context?.entityType ?? ("item" as LabelEntityType),
        sampleCodeId: activeCode?.id,
        locationPrint,
      }
    : null;
  const preview = useLabelPreview(previewInput, canPreview);
  const previewData = preview.state.data;
  const previewError =
    preview.state.status === "error" ? describeLabelError(preview.state.error).title : null;
  const sourceText = templateSourceText(template);
  /** 预览 422 聚合错误 → 校验清单（不只显示 title）。 */
  const previewIssues = useMemo(
    () =>
      (preview.state.error?.fieldErrors ?? []).map((issue) => ({
        code: "LABEL_TEMPLATE_INVALID" as const,
        message: issue.message,
        field: issue.path,
      })),
    [preview.state.error],
  );
  /** 介质提示与内容更新提示一起进警告条（不阻断）。 */
  const warningExtras = useMemo(() => {
    const texts: string[] = [];
    if (row?.contentUpdated) texts.push("上次导出后名称或位置有更新，可补打。");
    if (template) texts.push(...mediaHints(template.spec));
    return texts;
  }, [row?.contentUpdated, template]);

  /** 切换模板：旧 PDF 立即作废并按新模板重新准备；预览同步重排。 */
  const chooseTemplate = (nextId: string) => {
    if (nextId === template?.id) return;
    preparedHandle.invalidate();
    setSelectedTemplateId(nextId);
    setRegenerateNeeded(false);
    setErrorText(null);
    setNoticeText("已切换模板，标签将按新模板准备。");
  };

  /**
   * 切换位置打印选项：旧 PDF 立即作废并按新位置模式重新准备；
   * 预览请求由 hook 按新输入刷新，分享/记录使用新字节与模式快照。
   */
  const chooseLocationPrint = (next: LabelLocationPrint) => {
    if (next === locationPrint) return;
    preparedHandle.invalidate();
    setLocationPrint(next);
    setRegenerateNeeded(false);
    setErrorText(null);
    setNoticeText("已切换位置显示方式，标签将按新设置准备。");
  };

  /**
   * 记录写入：仅在真实动作成功后调用。
   *
   * 使用**生成字节时**的码、模板与位置模式快照（`codeId`/`renderTemplateId`/`renderLocationPrint`），
   * 不取可变的当前选择：分享是异步结果，期间实体行刷新可能换码或切换模板；已发起的分享/下载
   * 仍必须与生成字节同源，否则记录会落到别的码或服务端按模板与模式重算 renderKey 不一致而 409。
   * 非 stuck 动作统一写 `label_pdf` 变体。
   * 409 `LABEL_RENDER_KEY_STALE` 时作废旧字节并留下「重新生成」出口。
   */
  const writeRecord = async (
    action: "exported" | "shared" | "stuck",
    codeId: string | null,
    download: LabelRenderDownload | null,
    renderTemplateId: string | undefined,
    renderLocationPrint: LabelLocationPrint | undefined,
  ): Promise<boolean> => {
    if (!codeId) return false;
    if (action !== "stuck" && (!download || !download.renderKey)) {
      setErrorText("标签内容没有生成完整，请重新生成。");
      return false;
    }
    setBusy("record");
    try {
      await printMutation.mutateAsync({
        action,
        ...(action === "stuck" ? {} : { variant: "label_pdf" as const }),
        ...(action !== "stuck" && renderTemplateId ? { templateId: renderTemplateId } : {}),
        ...(action !== "stuck" && renderLocationPrint ? { locationPrint: renderLocationPrint } : {}),
        ...(action === "stuck"
          ? { items: [{ codeId }] }
          : { items: [{ codeId, renderKey: download?.renderKey ?? "" }] }),
      });
      onChanged?.();
      return true;
    } catch (error) {
      const view = describeLabelError(error);
      const prefix =
        action === "exported" ? "已生成，但记录失败。" : action === "shared" ? "已分享，但记录失败。" : "";
      if (view.action === "regenerate" && action !== "stuck") {
        // 渲染键失效：旧字节不可再分享/记录，清准备态并给可恢复动作。
        preparedHandle.invalidate();
        setRegenerateNeeded(true);
      }
      setErrorText(`${prefix}${labelErrorText(error)}`);
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** 分享结果收尾：分享成功才写 `shared + label_pdf`；取消不写记录不报错；其它失败给重试。 */
  const settleShare = async (
    pending: Promise<ShareOutcome>,
    snapshot: PreparedLabelPdf,
  ): Promise<void> => {
    let outcome: ShareOutcome;
    try {
      outcome = await pending;
    } catch {
      setErrorText("分享没有成功，请再试一次。");
      setBusy(null);
      return;
    }
    try {
      if (outcome === "shared") {
        const recorded = await writeRecord(
          "shared",
          snapshot.codeId,
          snapshot.download,
          snapshot.templateId,
          snapshot.locationPrint,
        );
        if (recorded) setNoticeText("已分享。贴好后记得点「标签贴好了」。");
      } else if (outcome === "blocked") {
        setErrorText("分享没有成功，请再试一次。");
      }
    } finally {
      setBusy(null);
    }
  };

  /**
   * 主操作：单击时同步构造 PDF File，并在同一用户手势链内调用系统分享（此前不 await）。
   * 只有浏览器明确不能分享文件时，才在同一手势内同步下载同一 PDF 并写 `exported + label_pdf`；
   * 其它分享失败保留已准备 PDF 供重试，不降级为下载。
   */
  const printPrepared = () => {
    if (!prepared || !activeCode || busy !== null) return;
    const snapshot = prepared;
    setErrorText(null);
    setNoticeText(null);
    setRegenerateNeeded(false);
    const file = downloadFile(snapshot.download);
    if (!canShareFiles([file])) {
      saveBlob(snapshot.download.blob, snapshot.download.filename);
      setNoticeText("这个浏览器不能直接分享文件，已改为下载同一份 PDF。");
      void writeRecord(
        "exported",
        snapshot.codeId,
        snapshot.download,
        snapshot.templateId,
        snapshot.locationPrint,
      );
      return;
    }
    setBusy("share");
    const pending = shareFiles([file]);
    void settleShare(pending, snapshot);
  };

  /** 409 渲染键失效后的「重新生成」：按当前模板与位置模式重新预生成。 */
  const regenerate = () => {
    setRegenerateNeeded(false);
    setErrorText(null);
    setNoticeText(null);
    preparedHandle.retry();
  };

  const confirmStuck = async () => {
    setErrorText(null);
    setRegenerateNeeded(false);
    const recorded = await writeRecord("stuck", activeCode?.id ?? null, null, undefined, undefined);
    if (recorded) {
      setStuckOpen(false);
      setNoticeText("已记录为已贴好");
    }
  };

  const issueNewCode = async () => {
    if (!context) return;
    setBusy("issue");
    setErrorText(null);
    try {
      const issued = await issue.mutateAsync({
        entityType: context.entityType,
        entityId: context.entityId,
      });
      setSelectedTemplateId(null);
      setNoticeText(`已生成新编码 ${issued.code}`);
      onChanged?.();
    } catch (error) {
      const view = describeLabelError(error);
      setErrorText(`${view.title}${view.description ? ` ${view.description}` : ""}`);
    } finally {
      setBusy(null);
    }
  };

  const close = () => {
    preparedHandle.invalidate();
    setRegenerateNeeded(false);
    setLocationPrint(LABEL_LOCATION_PRINT_DEFAULT);
    setNoticeText(null);
    setErrorText(null);
    setMoreOpen(false);
    setOverlay(null);
    setTransferDone(false);
    setTransferCode(null);
    onClose();
  };

  /**
   * 「更多 → 模板管理/打印记录」：先关闭当前 Sheet 再跳转。
   *
   * 本 Sheet 会内嵌在标签中心（重打入口）；只改 URL 而不关闭，Sheet 会继续盖住目标页签。
   */
  const openLabelCenter = (tab: "templates" | "records") => {
    close();
    navigate(`/labels?tab=${tab}`);
  };

  /** 转移子层关闭：成功后关闭整个标签 Sheet（成功页已由用户点「完成」），取消则回到标签 Sheet。 */
  const closeTransferLayer = () => {
    const done = transferDone;
    setOverlay(null);
    setTransferDone(false);
    setTransferCode(null);
    if (done) close();
  };

  const body = () => {
    if (!context) return null;
    if (rowQuery.isPending) {
      return <p className={feedbackStyles.sheetStatus}>正在读取标签状态…</p>;
    }
    if (rowQuery.isError) {
      const view = describeLabelError(rowQuery.error);
      return (
        <div className={feedbackStyles.offlineBody} role="alert">
          <p>{view.title}</p>
          <Button variant="ghost" size="sm" onClick={() => void rowQuery.refetch()}>
            重试
          </Button>
        </div>
      );
    }
    if (!row) {
      return <p className={feedbackStyles.sheetStatus}>没有找到这件物品的标签信息。</p>;
    }

    if (row.printState === "noCode") {
      return (
        <div className={feedbackStyles.offlineBody} data-testid="labels-sheet-no-code">
          <p>还没有标签码，生成后就能打印。</p>
          {canWrite && online ? (
            <ActionBar
              primary={{
                label: busy === "issue" ? "正在生成…" : "生成编码",
                onClick: () => void issueNewCode(),
                busy: busy === "issue",
                testId: "labels-issue-code",
              }}
            />
          ) : (
            <p className={feedbackStyles.inlineNote}>生成编码需要编辑权限并保持联网。</p>
          )}
          {errorText && <p className={feedbackStyles.inlineNoteError}>{errorText}</p>}
        </div>
      );
    }

    if (row.printState === "retired" || !activeCode) {
      return (
        <div className={feedbackStyles.offlineBody} data-testid="labels-sheet-retired">
          <p>标签已停用，需要换新码。</p>
          {canWrite && online ? (
            <ActionBar
              primary={{
                label: busy === "issue" ? "正在生成…" : "换新码",
                onClick: () => void issueNewCode(),
                busy: busy === "issue",
                testId: "labels-issue-code",
              }}
            />
          ) : (
            <p className={feedbackStyles.inlineNote}>换新码需要编辑权限并保持联网。</p>
          )}
          {errorText && <p className={feedbackStyles.inlineNoteError}>{errorText}</p>}
        </div>
      );
    }

    return (
      <div className={styles.sheetBody} data-testid="labels-sheet-body">
        <div className={styles.sheetSection}>
          <p className={styles.sheetLabel}>{entityLabelCaption(row)}</p>
        </div>

        {templates.data && templates.data.items.filter((item) => item.kind === context.entityType).length > 1 && (
          <div className={styles.sheetSection}>
            <p className={styles.sheetLabel}>模板 · {sourceText}</p>
            <div className={styles.templateSelect} role="group" aria-label="选择标签模板">
              {templates.data.items
                .filter((item) => item.kind === context.entityType)
                .map((item) => (
                  <ChipButton
                    key={item.id}
                    tone="choice"
                    pressed={item.id === template?.id}
                    onClick={() => chooseTemplate(item.id)}
                    testId={`labels-template-${item.id}`}
                  >
                    {item.name}
                    {item.isDefault ? " · 默认" : item.system ? " · 系统" : ""}
                  </ChipButton>
                ))}
            </div>
          </div>
        )}

        {templates.isError && (
          <div className={feedbackStyles.inlineErrorBox} role="alert" data-testid="labels-templates-fallback">
            <p>模板列表没有加载出来，本次按系统默认模板生成；网络恢复后可重试。</p>
            <Button variant="ghost" size="sm" onClick={() => void templates.refetch()}>
              重试
            </Button>
          </div>
        )}
        {canWrite && online && (
          <div className={styles.sheetSection}>
            <LabelLocationPrintControl
              value={locationPrint}
              onChange={chooseLocationPrint}
              locationEnabled={template ? template.spec.fields.location.enabled : undefined}
              disabled={busy !== null}
              testIdPrefix="labels-location-print"
            />
          </div>
        )}
        {noticeText && (
          <p className={feedbackStyles.inlineNote} role="status" data-testid="labels-sheet-notice">
            {noticeText}
          </p>
        )}

        {!online ? (
          <div className={feedbackStyles.offlineBody} data-testid="labels-sheet-offline">
            <p>离线 · 只能查看已同步的标签码与状态，打印和分享需要联网。</p>
            <p className={feedbackStyles.inlineNote}>标签码：{activeCode.code}</p>
          </div>
        ) : (
          <>
            <LabelPaperPreview
              preview={previewData}
              loading={preview.state.status === "loading" || preview.state.status === "debouncing"}
              errorText={previewError}
              onRetry={preview.retry}
              sizeDots={template?.spec.size ?? null}
              testId="labels-sheet-preview"
            />
            <PrintCheckList
              errors={previewIssues}
              warnings={previewData?.warnings ?? []}
              extraWarnings={warningExtras}
              testId="labels-sheet-checks"
            />
          </>
        )}

        {errorText && (
          <div className={feedbackStyles.inlineErrorBox} role="alert" data-testid="labels-sheet-error">
            <p>{errorText}</p>
            {regenerateNeeded && (
              <Button
                variant="ghost"
                size="sm"
                testId="labels-stale-regenerate"
                onClick={regenerate}
              >
                重新生成
              </Button>
            )}
          </div>
        )}
        {prepareError && !prepared && (
          <div
            className={feedbackStyles.inlineErrorBox}
            role="alert"
            data-testid="labels-sheet-prepare-error"
          >
            <p>标签还没有准备好。{prepareError}</p>
            <Button
              variant="ghost"
              size="sm"
              testId="labels-prepare-retry"
              onClick={preparedHandle.retry}
            >
              重试
            </Button>
          </div>
        )}
        {preview.state.status === "rate-limited" && (
          <p className={feedbackStyles.inlineNote}>预览太频繁，请稍等几秒；结果会自动更新。</p>
        )}

        {canWrite && online && (
          <div className={styles.sheetSection}>
            <ActionBar
              primary={{
                label: "打印标签",
                onClick: printPrepared,
                busy: preparing || busy === "share" || busy === "record",
                busyLabel: preparing
                  ? "正在准备…"
                  : busy === "share"
                    ? "正在分享…"
                    : busy === "record"
                      ? "正在记录…"
                      : undefined,
                disabled: !prepared,
                testId: "labels-print",
              }}
            />
            {row.printState === "exported" && (
              <Button
                variant="tint"
                block
                testId="labels-confirm-stuck"
                onClick={() => setStuckOpen(true)}
              >
                标签贴好了
              </Button>
            )}
            <div className={styles.moreList}>
              <RowButton
                layout="row"
                testId="labels-more-toggle"
                onClick={() => setMoreOpen((value) => !value)}
              >
                <span>更多</span>
                <Icon name={moreOpen ? "chevronUp" : "chevronDown"} size={16} strokeWidth={2} />
              </RowButton>
              {moreOpen && (
                <>
                  <RowButton
                    layout="row"
                    testId="labels-more-templates"
                    onClick={() => openLabelCenter("templates")}
                  >
                    <span>模板管理</span>
                    <Icon name="chevronRight" size={16} strokeWidth={2} />
                  </RowButton>
                  <RowButton
                    layout="row"
                    testId="labels-more-records"
                    onClick={() => openLabelCenter("records")}
                  >
                    <span>打印记录</span>
                    <Icon name="chevronRight" size={16} strokeWidth={2} />
                  </RowButton>
                  <RowButton
                    layout="row"
                    testId="labels-more-transfer"
                    onClick={() => {
                      if (!activeCode) return;
                      setTransferCode({ id: activeCode.id, code: activeCode.code });
                      setOverlay("transfer");
                    }}
                  >
                    <span>转移标签</span>
                    <Icon name="move" size={16} strokeWidth={1.9} />
                  </RowButton>
                  <RowButton
                    layout="row"
                    testId="labels-more-retire"
                    onClick={() => setOverlay("retire")}
                  >
                    <span>停用并换新码</span>
                    <Icon name="history" size={16} strokeWidth={1.9} />
                  </RowButton>
                </>
              )}
            </div>
            <p className={feedbackStyles.sheetStatus}>
              补打不会换码；旧标签请取下销毁。模板：{template ? templateSummary(template) : "系统默认"}
            </p>
          </div>
        )}

        {!canWrite && <p className={feedbackStyles.inlineNote}>打印和分享标签需要编辑权限。</p>}
      </div>
    );
  };

  return (
    <>
      <Sheet
        open={open && overlay === null}
        onClose={close}
        title={context ? `${context.entityName} · 标签` : "标签"}
        subtitle={template ? templateSummary(template) : undefined}
        detent="large"
        testId="labels-sheet"
        initialFocus=".sheet__title"
      >
        {body()}
      </Sheet>

      {context && transferCode && (
        <TransferSheet
          open={open && overlay === "transfer"}
          onClose={closeTransferLayer}
          codeId={transferCode.id}
          code={transferCode.code}
          entityType={context.entityType}
          fromEntityId={context.entityId}
          fromName={context.entityName}
          onTransferred={() => {
            // 成功页要保持可见：只刷新数据，不关闭；由用户点「完成」收尾。
            setTransferDone(true);
            setNoticeText("标签已转移");
            onChanged?.();
          }}
          onIssueSource={() => closeTransferLayer()}
        />
      )}
      {context && activeCode && (
        <RetireCodeDialog
          open={open && overlay === "retire"}
          onClose={() => setOverlay(null)}
          codeId={activeCode.id}
          entityType={context.entityType}
          entityId={context.entityId}
          entityName={context.entityName}
          onDone={() => {
            setNoticeText("已换新码，可以打印新标签了");
            onChanged?.();
          }}
        />
      )}
      <ConfirmDialog
        open={stuckOpen}
        title="标签贴好了吗？"
        description="确认后会记录「已贴好」；这不会验证物理位置，只代表你确认过。"
        confirmLabel="已贴好"
        cancelLabel="还没"
        onConfirm={() => void confirmStuck()}
        onCancel={() => setStuckOpen(false)}
        testId="labels-stuck-confirm"
      />
    </>
  );
}
