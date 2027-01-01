/**
 * BatchPrintPanel：批量打印页（筛选 → 勾选 → 显式预检 → 生成多页 PDF / 分批照片）。
 *
 * 主路径：iPhone/iPad 生成单份多页 PDF（≤100 页）→ 两步分享 → 汉码 App 文档打印；
 * 桌面：下载 PDF 后写 exported。次路径：分批照片（每批 ≤9 张）逐批分享，成功批次不回滚。
 *
 * 约束（`docs/design/pages/label-batch.md`）：
 * - 一次批量只能用同一模板：dryRun / 生成 / 照片渲染 / 记录请求都显式携带当前模板 id，
 *   行类型与模板 kind 不一致时不可勾选（按类型分开批量），预检与生成同一判定；
 * - 位置打印模式与模板并列进入预检缓存键、缩略图预览、生成与记录；切换清空预检/已准备产物
 *   但保留选择，已准备 PDF/照片记录生成时的模式快照；
 * - 选中变化不自动 dryRun；点「预检」才请求，结果缓存 60s（选择集合 + 模板）；
 *   选中集合或模板变化 → 预检结果立即失效回「未预检」，不保留旧 chips；
 * - 只有 active 码实体可勾选；无码/已停用行禁用并给出口；
 * - 全部选中项可打印才允许生成（客户端门禁与服务端 422 同口径）；429 按 Retry-After 暂停，
 *   到期自动恢复；
 * - 分批照片的批次索引随选择/模板/筛选变化重置；每批分享前以准备时批次快照为准；
 *   全部批次完成后显示完成态并可重新开始（不出现永久禁用）；
 * - 渲染/生成纯读 0 写；记录只在字节返回并完成分享/下载后写入；记录失败保持失败态可重试，
 *   不显示成功 Toast。
 *
 * 结构：状态、查询与动作在 `useBatchPrintPanel`（无 JSX hook）；本组件只编排 BatchFilters、
 * BatchEntityList 与批量操作区，不持有请求或记录逻辑。
 */
import { ActionBar } from "../../../components/layout/ActionBar";
import { Button, ChipButton } from "../../../components/ui";
import { photoBatchText } from "../model";
import { BatchEntityList } from "./BatchEntityList";
import { BatchFilters } from "./BatchFilters";
import { useBatchPrintPanel } from "./useBatchPrintPanel";
import styles from "./labels-batch.module.css";
import feedbackStyles from "./labels-feedback.module.css";
import sheetStyles from "./labels-sheets.module.css";

/** 批量打印面板属性。 */
export interface BatchPrintPanelProps {
  canWrite: boolean;
}

/** 渲染批量打印页内容。 */
export function BatchPrintPanel({ canWrite }: BatchPrintPanelProps) {
  const {
    online,
    apple,
    canRun,
    busy,
    rateLimited,
    selected,
    entityFilter,
    scope,
    roomId,
    cabinetId,
    query,
    rows,
    template,
    locationPrint,
    templates,
    tree,
    list,
    canGenerate,
    preflight,
    preflightOk,
    preflightByCode,
    chips,
    infoText,
    errorText,
    preparedPdf,
    preparedPhotos,
    photoBatchIndex,
    preparedPhotoBatch,
    photoBatchesCount,
    photoAllDone,
    photoProgress,
    pendingPdfRecord,
    pendingPhotoRecord,
    pageSelectable,
    allPageSelected,
    goBack,
    chooseEntityFilter,
    chooseTemplate,
    chooseLocationPrint,
    onScopeChange,
    onRoomChange,
    onCabinetChange,
    onQueryChange,
    toggle,
    toggleAll,
    runPreflight,
    generatePdf,
    sharePdf,
    sharePhotos,
    cancel,
    cancelPreparedPdf,
    cancelPreparedPhotos,
    handlePhotosAction,
    clearSelection,
  } = useBatchPrintPanel(canWrite);

  return (
    <div className={styles.batchBody} data-testid="batch-print-panel">
      <BatchFilters
        online={online}
        busy={busy !== null}
        entityFilter={entityFilter}
        scope={scope}
        roomId={roomId}
        cabinetId={cabinetId}
        query={query}
        template={template}
        locationPrint={locationPrint}
        templateItems={templates.data?.items ?? []}
        templatesError={templates.isError}
        rooms={tree.data?.rooms ?? []}
        onRetryTemplates={() => void templates.refetch()}
        onEntityFilter={chooseEntityFilter}
        onScope={onScopeChange}
        onRoom={onRoomChange}
        onCabinet={onCabinetChange}
        onQuery={onQueryChange}
        onTemplate={chooseTemplate}
        onLocationPrint={chooseLocationPrint}
      />

      <div className={styles.batchChips}>
        <span className={styles.filterLabel}>已选 {selected.size} 个</span>
        <ChipButton
          tone="preflight"
          disabled={!canRun || rateLimited || selected.size === 0 || busy !== null || !template}
          onClick={() => void runPreflight()}
          testId="batch-preflight"
        >
          {busy === "preflight" ? "预检中…" : preflight ? "重新预检" : "预检"}
        </ChipButton>
        <span
          className={`${styles.preflightChip} ${preflight ? styles.preflightChipActive : ""}`.trim()}
          data-testid="batch-preflight-chips"
        >
          {preflight ? chips.text : "未预检"}
        </span>
        {selected.size > 0 && (
          <ChipButton tone="preflight" onClick={clearSelection}>
            清空选择
          </ChipButton>
        )}
      </div>

      {preflight && !preflightOk && (
        <p className={feedbackStyles.inlineNote} role="status" data-testid="batch-preflight-blocked">
          有不可打印或需调整的标签（其中可能包含模板类型不一致的行）：请按提示调整，或按类型分开批量后重新预检，再生成。
        </p>
      )}
      {infoText && (
        <p className={feedbackStyles.inlineNote} role="status" data-testid="batch-info">
          {infoText}
        </p>
      )}
      {errorText && (
        <p className={feedbackStyles.inlineNoteError} role="alert" data-testid="batch-error">
          {errorText}
        </p>
      )}

      <BatchEntityList
        entityFilter={entityFilter}
        rows={rows}
        selected={selected}
        template={template}
        locationPrint={locationPrint}
        preflightByCode={preflightByCode}
        canRun={canRun}
        online={online}
        listPending={list.isPending}
        listError={list.isError ? list.error : null}
        hasNextPage={list.hasNextPage}
        fetchingNextPage={list.isFetchingNextPage}
        pageSelectable={pageSelectable}
        allPageSelected={allPageSelected}
        onRetry={() => void list.refetch()}
        onLoadMore={() => void list.fetchNextPage()}
        onToggle={toggle}
        onToggleAll={toggleAll}
        onBack={goBack}
      />

      {preparedPdf && (
        <div className={sheetStyles.sheetSection}>
          <p className={styles.progressText}>PDF 已准备好（{preparedPdf.codeIds.length} 页），再点一次分享。</p>
          <ActionBar
            primary={{
              label: "分享 PDF 文档",
              onClick: () => void sharePdf(),
              busy: busy === "pdf",
              testId: "batch-share-pdf",
            }}
            secondary={{ label: "取消", onClick: cancelPreparedPdf }}
          />
        </div>
      )}

      {preparedPhotos.length > 0 && (
        <div className={sheetStyles.sheetSection}>
          <p className={styles.progressText}>
            {pendingPhotoRecord
              ? "这一批照片已分享，但记录没有写成功；可以只重试记录。"
              : `${photoBatchText(preparedPhotoBatch, photoBatchesCount, preparedPhotos.length)}已准备好，再点一次分享。`}
          </p>
          <ActionBar
            primary={{
              label: pendingPhotoRecord ? "重试记录" : `分享这一批（${preparedPhotos.length} 张）`,
              onClick: () => void sharePhotos(),
              busy: busy === "photos" || busy === "record",
              testId: "batch-share-photos",
            }}
            secondary={{
              label: "取消这一批",
              onClick: cancelPreparedPhotos,
            }}
          />
        </div>
      )}

      {!preparedPdf && preparedPhotos.length === 0 && (
        <div className={sheetStyles.sheetSection}>
          {photoAllDone && (
            <p className={feedbackStyles.inlineNote} role="status" data-testid="batch-photos-done">
              照片批次已完成（{photoBatchesCount}/{photoBatchesCount} 批）。可以点「重新开始分批照片」再打一轮。
            </p>
          )}
          <ActionBar
            primary={{
              label: pendingPdfRecord
                ? busy === "record"
                  ? "正在补写记录…"
                  : "重试记录"
                : apple
                  ? busy === "pdf"
                    ? "正在生成 PDF…"
                    : `生成并分享 PDF（${selected.size} 页）`
                  : busy === "pdf"
                    ? "正在生成 PDF…"
                    : `下载多页 PDF（${selected.size} 页）`,
              onClick: () => void generatePdf(),
              busy: busy === "pdf" || busy === "record",
              disabled: pendingPdfRecord
                ? busy !== null
                : !canGenerate || selected.size === 0,
              testId: "batch-generate-pdf",
            }}
            secondary={
              apple && !pendingPdfRecord
                ? {
                    label: photoAllDone
                      ? "重新开始分批照片"
                      : `分批照片打印（第 ${photoBatchIndex + 1}/${photoBatchesCount} 批）`,
                    onClick: handlePhotosAction,
                    disabled: !canGenerate || photoBatchesCount === 0 || busy !== null,
                    testId: "batch-photos",
                  }
                : undefined
            }
            notice={
              rateLimited
                ? "请求太频繁：已按服务器要求暂停，到期后可以继续，不需要刷新。"
                : busy === "photos"
                  ? `已生成 ${photoProgress.done}/${photoProgress.total}`
                  : busy === "pdf"
                    ? "正在生成，请稍候…"
                    : pendingPdfRecord
                      ? "记录失败不会丢失已生成的文件；重试只补写记录。"
                      : !online
                        ? "离线时不能生成，联网后再试。"
                        : selected.size === 0
                          ? "选中后先预检，再生成。"
                          : !preflight
                            ? "选中后先预检，全部显示“可打印”后再生成。"
                            : !preflightOk
                              ? "预检未全部通过：请按提示调整，或按类型分开批量。"
                              : undefined
            }
          />
          {busy !== null && (
            <Button variant="ghost" block size="sm" onClick={cancel}>
              取消生成
            </Button>
          )}
          <p className={styles.batchFooterNote}>
            补打不会换码；旧标签请取下销毁。检查通过后再生成，避免浪费标签纸。
          </p>
        </div>
      )}
    </div>
  );
}
