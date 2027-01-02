/**
 * LabelsSheet：单件标签核心界面（物品/收纳盒详情与扫码结果共用）。
 *
 * 职责：预览 → 选择模板 → 平台化分享/导出 → 成功后写打印记录 → 贴好确认；
 * 更多入口：模板管理、打印记录、转移标签、停用并换新码、打印指引；位置打印选项只作用于本次预览/打印。
 *
 * 反馈：写/复制结果用 Sheet 内行内说明（成功 notice / 失败 error），不弹全局 Toast 压浮层。
 * 边界：
 * - 渲染/预览/批量生成是纯读：本组件只在真实动作成功后调用 `POST /label-prints`；
 * - 分享取消（AbortError）不写记录、不弹错误；`NotAllowedError` 给可见降级与重试；
 * - 离线不请求预览、不伪造纸面，禁用分享/导出并解释；
 * - viewer 不打开本 Sheet（入口处已按角色禁用），本组件仍对 !canWrite 给出说明。
 * - 切换模板或位置模式时旧已准备字节作废；分享/记录沿用生成字节时的模板与位置模式快照。
 *
 * 依赖方向：features/labels → features/codes（读实体行/错误映射）+ DataSource（经 mutations）。
 */
import { useMemo, useState } from "react";
import type { LabelEntityType, LabelRenderDownload } from "../../../data/datasource/types";

import { useDataSource } from "../../../data/datasource/context";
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
import type { LabelLocationPrint, LabelVariant } from "@guiwei/shared";
import { isAppleMobile, saveBlob, shareFiles } from "../file-actions";
import { useLabelPreview, useLabelTemplatesQuery } from "../queries";
import { useCreateLabelPrintMutation } from "../mutations";
import {
  DEFAULT_LABEL_SIZE_MM,
  LABEL_LOCATION_PRINT_DEFAULT,
  mediaHints,
  printGuideSize,
  resolveDefaultTemplate,
  templateSourceText,
  templateSummary,
} from "../model";
import { LabelLocationPrintControl } from "./LabelLocationPrintControl";
import { LabelPaperPreview } from "./LabelPaperPreview";
import { PrintCheckList } from "./PrintCheckList";
import { PrintGuideSheet } from "./PrintGuideSheet";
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
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  const rowQuery = useEntityLabelQuery(context?.entityType ?? "item", context?.entityId);
  const row = rowQuery.data?.items[0];
  const templates = useLabelTemplatesQuery(context?.entityType);
  const printMutation = useCreateLabelPrintMutation();
  const issue = useIssueCodeMutation();

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  /** 位置打印模式：只影响本次预览/打印，不写入模板与实体。 */
  const [locationPrint, setLocationPrint] = useState<LabelLocationPrint>(LABEL_LOCATION_PRINT_DEFAULT);
  const [busy, setBusy] = useState<"png" | "pdf" | "share" | "record" | "issue" | null>(null);
  /**
   * 已生成待分享的文件 + 渲染时的模板与位置模式快照：分享与记录必须使用同一
   * renderKey/templateId/locationPrint，否则切换后会把旧字节分享出去。
   */
  const [prepared, setPrepared] = useState<{
    download: LabelRenderDownload;
    templateId?: string;
    /** 生成字节时的位置打印模式：分享与记录必须与字节同源。 */
    locationPrint: LabelLocationPrint;
  } | null>(null);
  /** 切换模板后的可见提示（旧字节已作废，需要重新生成）。 */
  const [noticeText, setNoticeText] = useState<string | null>(null);
  /**
   * 409 `LABEL_RENDER_KEY_STALE` 的恢复出口：记录失败时保留失败动作，
   * 界面给「重新生成」按钮（标签 Sheet 设计要求，不能只能关掉重开）。
   */
  const [staleAction, setStaleAction] = useState<"share" | "pdf" | "png" | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [stuckOpen, setStuckOpen] = useState(false);
  /**
   * 子层（指引/转移/停用换码）：同一时刻只显示一层，先关当前再开下一层，
   * 不在标签 Sheet 上叠第二层 Sheet（见 `docs/design/pages/label-sheet.md` 叠层规则）。
   */
  const [overlay, setOverlay] = useState<"guide" | "transfer" | "retire" | null>(null);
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
  const size = template
    ? printGuideSize(template.spec)
    : { widthMm: DEFAULT_LABEL_SIZE_MM.width, heightMm: DEFAULT_LABEL_SIZE_MM.height };
  const platformApple = useMemo(() => isAppleMobile(), []);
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

  /** 切换模板：旧模板字节立即作废，主操作回到「重新生成」；预览按新模板重排。 */
  const chooseTemplate = (nextId: string) => {
    if (nextId === template?.id) return;
    setSelectedTemplateId(nextId);
    setPrepared(null);
    setStaleAction(null);
    setErrorText(null);
    setNoticeText("已切换模板，请重新生成图片或 PDF 后再分享。");
  };

  /**
   * 切换位置打印选项：旧字节立即作废（预览请求由 hook 按新输入刷新），
   * 分享/记录必须使用重新生成后的字节与模式快照。
   */
  const chooseLocationPrint = (next: LabelLocationPrint) => {
    if (next === locationPrint) return;
    setLocationPrint(next);
    setPrepared(null);
    setStaleAction(null);
    setErrorText(null);
    setNoticeText("已切换位置显示方式，请重新生成图片或 PDF 后再分享。");
  };

  /**
   * 记录写入：仅在真实动作成功后调用。
   *
   * 使用**渲染时**的模板与位置模式快照（`renderTemplateId`/`renderLocationPrint`），不取可变的
   * 当前选择：两步分享中切换后旧字节已作废，但记录仍必须与生成字节同源；服务端按模板与模式
   * 重算 renderKey 不一致会 409。
   * 409 `LABEL_RENDER_KEY_STALE` 时清掉旧字节并留下「重新生成」出口。
   */
  const writeRecord = async (
    action: "exported" | "shared" | "stuck",
    variant: LabelVariant | null,
    download: LabelRenderDownload | null,
    renderTemplateId: string | undefined,
    renderLocationPrint: LabelLocationPrint | undefined,
    staleRetry: "share" | "pdf" | "png" | null,
  ): Promise<boolean> => {
    if (!activeCode) return false;
    if (action !== "stuck" && (!download || !download.renderKey)) {
      setErrorText("标签内容没有生成完整，请重新生成。");
      return false;
    }
    setBusy("record");
    try {
      await printMutation.mutateAsync({
        action,
        ...(variant ? { variant } : {}),
        ...(action !== "stuck" && renderTemplateId ? { templateId: renderTemplateId } : {}),
        ...(action !== "stuck" && renderLocationPrint ? { locationPrint: renderLocationPrint } : {}),
        ...(action === "stuck"
          ? { items: [{ codeId: activeCode.id }] }
          : { items: [{ codeId: activeCode.id, renderKey: download?.renderKey ?? "" }] }),
      });
      onChanged?.();
      return true;
    } catch (error) {
      const view = describeLabelError(error);
      if (view.action === "regenerate") {
        // 渲染键失效：旧文件不可再分享/记录，清准备态并给可恢复动作。
        setPrepared(null);
        setStaleAction(staleRetry);
        setErrorText(labelErrorText(error));
      } else {
        const prefix =
          action === "exported" ? "已生成，但记录失败。" : action === "shared" ? "已分享，但记录失败。" : "";
        setErrorText(`${prefix}${labelErrorText(error)}`);
      }
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** 数据源取渲染字节（0 写；记录只在下载/分享成功后写；渲染与记录同模板、同位置模式）。 */
  const fetchRender = async (
    kind: "png" | "pdf",
  ): Promise<{
    download: LabelRenderDownload;
    templateId?: string;
    locationPrint: LabelLocationPrint;
  }> => {
    if (!activeCode) throw new Error("标签码不可用");
    const templateId = template?.id;
    const renderLocationPrint = locationPrint;
    const download =
      kind === "png"
        ? await dataSource.labelRenders.png(activeCode.id, {
            scale: 2,
            ...(templateId ? { templateId } : {}),
            locationPrint: renderLocationPrint,
          })
        : await dataSource.labelRenders.pdf(activeCode.id, {
            ...(templateId ? { templateId } : {}),
            locationPrint: renderLocationPrint,
          });
    return { download, templateId, locationPrint: renderLocationPrint };
  };

  /** 下载 PDF（桌面主路径）：字节返回并触发下载后写 exported+label_pdf。 */
  const downloadPdf = async () => {
    if (!activeCode) return;
    setBusy("pdf");
    setErrorText(null);
    setNoticeText(null);
    setStaleAction(null);
    try {
      const {
        download,
        templateId: renderTemplateId,
        locationPrint: renderLocationPrint,
      } = await fetchRender("pdf");
      saveBlob(download.blob, download.filename);
      const recorded = await writeRecord(
        "exported",
        "label_pdf",
        download,
        renderTemplateId,
        renderLocationPrint,
        "pdf",
      );
      if (recorded) setNoticeText("已导出 PDF，可以打印了");
    } catch (error) {
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
    }
  };

  /** 下载 PNG：保存成功写 exported+png_2x（iOS 次操作「保存 PNG」同源）。 */
  const downloadPng = async () => {
    if (!activeCode) return;
    setBusy("png");
    setErrorText(null);
    setNoticeText(null);
    setStaleAction(null);
    try {
      const {
        download,
        templateId: renderTemplateId,
        locationPrint: renderLocationPrint,
      } = await fetchRender("png");
      saveBlob(download.blob, download.filename);
      const recorded = await writeRecord(
        "exported",
        "png_2x",
        download,
        renderTemplateId,
        renderLocationPrint,
        "png",
      );
      if (recorded) setNoticeText("标签图片已保存");
    } catch (error) {
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
    }
  };

  /** 两步分享：第一步生成并准备文件；第二步在用户手势内分享。 */
  const prepareShare = async () => {
    setBusy("share");
    setErrorText(null);
    setNoticeText(null);
    setStaleAction(null);
    try {
      const preparedRender = await fetchRender("png");
      setPrepared(preparedRender);
    } catch (error) {
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
    }
  };

  const sharePrepared = async () => {
    if (!prepared) return;
    setBusy("share");
    setErrorText(null);
    setNoticeText(null);
    try {
      const file = new File([prepared.download.blob], prepared.download.filename, {
        type: prepared.download.contentType || "image/png",
      });
      const outcome = await shareFiles([file]);
      if (outcome === "shared") {
        const recorded = await writeRecord(
          "shared",
          "png_2x",
          prepared.download,
          prepared.templateId,
          prepared.locationPrint,
          "share",
        );
        if (recorded) {
          setNoticeText("已分享。贴好后记得点「已贴好」");
          setPrepared(null);
        }
      } else if (outcome === "blocked") {
        setErrorText("分享没有成功。可以再试一次，或保存 PNG / 导出 PDF 后用汉码 App 打印。");
      }
    } finally {
      setBusy(null);
    }
  };

  /** 409 渲染键失效后的「重新生成」：按失败的动作重新取字节并回到可重试状态。 */
  const regenerate = () => {
    const failed = staleAction;
    setStaleAction(null);
    setErrorText(null);
    setNoticeText(null);
    if (failed === "pdf") void downloadPdf();
    else if (failed === "png") void downloadPng();
    else void prepareShare();
  };

  const confirmStuck = async () => {
    const recorded = await writeRecord("stuck", null, null, undefined, undefined, null);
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
    setPrepared(null);
    setStaleAction(null);
    setLocationPrint(LABEL_LOCATION_PRINT_DEFAULT);
    setNoticeText(null);
    setErrorText(null);
    setMoreOpen(false);
    setOverlay(null);
    setTransferDone(false);
    setTransferCode(null);
    onClose();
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
            {staleAction && (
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
        {preview.state.status === "rate-limited" && (
          <p className={feedbackStyles.inlineNote}>预览太频繁，请稍等几秒；结果会自动更新。</p>
        )}

        {canWrite && online && (
          <div className={styles.sheetSection}>
            <ActionBar
              primary={
                platformApple
                  ? {
                      label:
                        busy === "share"
                          ? "正在准备…"
                          : prepared
                            ? "分享标签图片"
                            : "生成标签图片",
                      onClick: () => void (prepared ? sharePrepared() : prepareShare()),
                      busy: busy === "share",
                      testId: "labels-share",
                    }
                  : {
                      label: busy === "pdf" ? "正在生成…" : "下载打印 PDF",
                      onClick: () => void downloadPdf(),
                      busy: busy === "pdf",
                      testId: "labels-pdf",
                    }
              }
              secondary={
                platformApple
                  ? { label: "导出 PDF", onClick: () => void downloadPdf(), testId: "labels-pdf" }
                  : { label: "下载 PNG", onClick: () => void downloadPng(), testId: "labels-png" }
              }
            />
            {platformApple && (
              <Button
                variant="ghost"
                block
                size="sm"
                testId="labels-save-png"
                onClick={() => void downloadPng()}
              >
                保存 PNG
              </Button>
            )}
            {canWrite && online && row.printState === "exported" && (
              <Button variant="tint" block testId="labels-confirm-stuck" onClick={() => setStuckOpen(true)}
              >
                标签贴好了
              </Button>
            )}
            <div className={styles.moreList}>
              <RowButton layout="row" onClick={() => setOverlay("guide")}>
                <span>在汉码 App 里打印</span>
                <span className={styles.moreRowCaption}>
                  {size.widthMm} × {size.heightMm} 毫米
                </span>
              </RowButton>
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
                  <RowButton layout="row" onClick={() => navigate("/labels?tab=templates")}>
                    <span>模板管理</span>
                    <Icon name="chevronRight" size={16} strokeWidth={2} />
                  </RowButton>
                  <RowButton layout="row" onClick={() => navigate("/labels?tab=records")}>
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
      <PrintGuideSheet
        open={open && overlay === "guide"}
        onClose={() => setOverlay(null)}
        spec={template?.spec ?? null}
        context={platformApple ? "iphone" : "desktop"}
      />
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
