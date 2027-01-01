/**
 * useBatchPrintPanel：批量打印页的状态、查询与动作编排 hook（无 JSX）。
 *
 * 职责：持有筛选、选择、预检、生成、分享、记录与限流状态及请求，派生视图所需字段与回调；
 * BatchPrintPanel 只负责渲染与组合 BatchFilters / BatchEntityList。
 * 边界：不渲染 UI、不声明样式、不导入组件；不复制模型纯函数与记录写入口。
 * 依赖方向：features/labels 数据层/模型纯函数、共享数据 hooks、file-actions；
 * 不导入页面或共享 UI 组件，避免与视图形成循环依赖。
 *
 * 关键不变量：
 * - 选中集合、模板、预检与已准备产物收敛到同一快照；切换筛选/模板/选择会清空旧产物；
 * - 位置打印模式参与预检缓存键与全部生成/记录请求；切换模式清空预检与已准备产物但保留选择，
 *   已准备 PDF/照片与待补写记录携带生成时模式快照；
 * - 渲染/生成纯读 0 写；记录只在真实下载/分享成功后写；记录失败保留重试出口，不伪造成功；
 * - 429 按 Retry-After 暂停，到期自动恢复；生成中离开页面由 hook 内的 beforeunload 保护。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  BatchPreflightResponse,
  LabelEntityView,
  LabelLocationPrint,
  LabelTemplateKind,
  LocationTreeResponse,
} from "@guiwei/shared";

import { useToast } from "../../../app/providers/ToastProvider";
import { useDataSource } from "../../../data/datasource/context";
import { isAppError } from "../../../data/http/app-error";
import { QK, STALE_TIMES, useReadQuery } from "../../../data/index";
import { useOnlineStatus } from "../../../data/query/use-online-status";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { labelErrorText } from "../../codes/model";
import { useCodesPageQuery } from "../../codes/queries";
import { useCreateLabelPrintMutation } from "../mutations";
import { useLabelTemplatesQuery } from "../queries";
import {
  BATCH_MAX_SELECTION,
  LABEL_LOCATION_PRINT_DEFAULT,
  batchRowTemplateMismatch,
  isSelectableEntity,
  photoBatches,
  preflightAllPrintable,
  preflightChips,
  resolveBatchTemplate,
  selectionLimitText,
  type BatchEntityFilter,
  type BatchScope,
} from "../model";
import { isAppleMobile, saveBlob, shareFiles } from "../file-actions";
import type {
  BatchPdfRecordPayload,
  BatchPhotoRecordPayload,
  BatchPrintBusy,
  PreparedBatchPdf,
  PreparedBatchPhoto,
} from "./batch-print-types";

/**
 * 计算并返回批量打印页的状态、派生值与动作。
 *
 * @param canWrite 当前会话是否具备标签写权限（editor 及以上）。
 * @returns 批量打印页控制器；视图只消费返回值渲染。
 * @remarks 会发起 location/codes/templates 查询、批量预检/渲染、系统分享/下载与记录写入；
 *   失败通过 errorText/rateLimited 暴露，不抛给视图。
 */
export function useBatchPrintPanel(canWrite: boolean) {
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  const navigate = usePlatformNavigate();
  const toast = useToast();
  const apple = useMemo(isAppleMobile, []);
  const canRun = canWrite && online;

  const [entityFilter, setEntityFilter] = useState<BatchEntityFilter>("all");
  const [scope, setScope] = useState<BatchScope>("unprinted");
  const [roomId, setRoomId] = useState("");
  const [cabinetId, setCabinetId] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [selectedRows, setSelectedRows] = useState<ReadonlyMap<string, LabelEntityView>>(new Map());
  const [templateId, setTemplateId] = useState<string | null>(null);
  /** 位置打印模式：只影响本次预检/预览/生成/记录，不写入模板或实体。 */
  const [locationPrint, setLocationPrint] = useState<LabelLocationPrint>(LABEL_LOCATION_PRINT_DEFAULT);
  const [preflight, setPreflight] = useState<BatchPreflightResponse | null>(null);
  const [busy, setBusy] = useState<BatchPrintBusy>(null);
  /** 已准备的多页 PDF：携带生成时的 codeIds/templateId 快照，分享与记录同源。 */
  const [preparedPdf, setPreparedPdf] = useState<PreparedBatchPdf | null>(null);
  /** 已准备的照片批次：逐张携带生成时 templateId 快照。 */
  const [preparedPhotos, setPreparedPhotos] = useState<PreparedBatchPhoto[]>([]);
  const [photoBatchIndex, setPhotoBatchIndex] = useState(0);
  /** 已生成照片所属批次（分享/记录用该快照，不读可能已变化的当前批次）。 */
  const [preparedPhotoBatch, setPreparedPhotoBatch] = useState(0);
  const [photoProgress, setPhotoProgress] = useState({ done: 0, total: 0 });
  const [errorText, setErrorText] = useState<string | null>(null);
  const [infoText, setInfoText] = useState<string | null>(null);
  /** 429 Retry-After 暂停截止时间；期间禁止再发批量请求（不再连续撞限流）。 */
  const [rateLimitedUntil, setRateLimitedUntil] = useState<number | null>(null);
  /** 已真实下载/分享但记录写失败：保留重试记录出口，不重复生成或分享。 */
  const [pendingPdfRecord, setPendingPdfRecord] = useState<BatchPdfRecordPayload | null>(null);
  const [pendingPhotoRecord, setPendingPhotoRecord] = useState<BatchPhotoRecordPayload | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** 生成批次代次：取消后自增，避免已取消的异步结果再写回状态。 */
  const generationRef = useRef(0);
  const preflightCache = useRef<{ key: string; result: BatchPreflightResponse; at: number } | null>(null);

  const tree = useReadQuery<LocationTreeResponse>(
    QK.locations.tree({ withContainers: false }),
    (source, options) => source.cabinets.getLocationTree({ withContainers: false }, options),
    { staleTime: STALE_TIMES.cabinets },
  );
  const list = useCodesPageQuery({
    ...(entityFilter === "all" ? {} : { entityType: entityFilter }),
    ...(scope === "all" ? {} : { printState: scope }),
    ...(roomId ? { roomId } : {}),
    ...(cabinetId ? { cabinetId } : {}),
    ...(query.trim() ? { q: query.trim() } : {}),
    limit: 50,
  });
  const templates = useLabelTemplatesQuery();
  const printMutation = useCreateLabelPrintMutation();

  const rows = useMemo(
    () => list.data?.pages.flatMap((page) => page?.items ?? []) ?? [],
    [list.data],
  );
  const template = useMemo(() => {
    const all = templates.data?.items ?? [];
    const explicit = templateId ? all.find((item) => item.id === templateId) : undefined;
    return explicit ?? resolveBatchTemplate(all, entityFilter);
  }, [templates.data, templateId, entityFilter]);
  const codeIds = useMemo(() => [...selected], [selected]);
  const preflightOk = preflightAllPrintable(preflight, codeIds.length);
  const chips = preflightChips(preflight);
  /** Retry-After 暂停到期自动恢复：暂停不是永久禁用，也不要求刷新页面。 */
  useEffect(() => {
    if (rateLimitedUntil === null) return;
    const remaining = rateLimitedUntil - Date.now();
    if (remaining <= 0) {
      setRateLimitedUntil(null);
      return;
    }
    const timer = window.setTimeout(() => setRateLimitedUntil(null), remaining);
    return () => window.clearTimeout(timer);
  }, [rateLimitedUntil]);
  const rateLimited = rateLimitedUntil !== null;
  const canGenerate =
    canRun && !rateLimited && codeIds.length > 0 && preflightOk && Boolean(template) && busy === null;
  const preflightByCode = useMemo(() => {
    const map = new Map<string, BatchPreflightResponse["items"][number]>();
    for (const item of preflight?.items ?? []) map.set(item.codeId, item);
    return map;
  }, [preflight]);

  // 生成中离开页面提示（刷新/关闭标签页）。
  useEffect(() => {
    if (busy !== "pdf" && busy !== "photos") return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [busy]);

  const rememberRow = (row: LabelEntityView) => {
    setSelectedRows((current) => {
      const next = new Map(current);
      next.set(row.code?.id ?? row.entityId, row);
      return next;
    });
  };

  /** 清空选择并让预检失效（筛选切换时避免跨筛选静默携带已选项）。 */
  const resetSelection = () => {
    setSelected(new Set());
    setSelectedRows(new Map());
    setPreflight(null);
    preflightCache.current = null;
  };

  /**
   * 清空已准备/待记录产物（选择/模板/筛选变化后，旧字节与旧批次索引都不再对应当前选择）。
   *
   * 必须同时把 `photoBatchIndex` 归零：否则“分享完第 1 批后再加几个”会从第 2 批开始，
   * 静默跳过新选中的前 9 个标签；全部批次完成后也会永久停在“没有当前批次”。
   */
  const resetPrepared = () => {
    setPreparedPdf(null);
    setPreparedPhotos([]);
    setPendingPdfRecord(null);
    setPendingPhotoRecord(null);
    setPreparedPhotoBatch(0);
    setPhotoBatchIndex(0);
    setPhotoProgress({ done: 0, total: 0 });
  };

  /** 清空选择并让预检/已准备产物失效。 */
  const clearSelection = () => {
    resetSelection();
    resetPrepared();
    setErrorText(null);
  };

  /** 记录 429 的 Retry-After 暂停窗口；其余错误返回 false。 */
  const noteRateLimit = (error: unknown): boolean => {
    if (!isAppError(error) || error.code !== "RATE_LIMITED") return false;
    const seconds = Math.max(1, error.retryAfter ?? 30);
    setRateLimitedUntil(Date.now() + seconds * 1000);
    return true;
  };

  /** 模板类型变化：移除不匹配类型的选择；物品与收纳盒分开批量。 */
  const pruneSelectionForKind = (kind: LabelTemplateKind) => {
    const kept = new Set<string>();
    let removed = 0;
    for (const id of selected) {
      const row = selectedRows.get(id);
      if (!row || row.entityType === kind) kept.add(id);
      else removed += 1;
    }
    if (removed === 0) return;
    setSelected(kept);
    setSelectedRows((current) => {
      const next = new Map(current);
      for (const id of next.keys()) if (!kept.has(id)) next.delete(id);
      return next;
    });
    setPreflight(null);
    setInfoText(`已移除 ${removed} 个类型不同的标签；物品与收纳盒要分开批量。`);
  };

  /** 切换批量模板（显式模板决定整批类型；预检/生成/渲染/记录同一模板）。 */
  const chooseTemplate = (nextId: string | null) => {
    setTemplateId(nextId);
    setPreflight(null);
    resetPrepared();
    setErrorText(null);
    const all = templates.data?.items ?? [];
    const next = nextId
      ? all.find((item) => item.id === nextId)
      : resolveBatchTemplate(all, entityFilter);
    if (next) pruneSelectionForKind(next.kind);
  };

  /**
   * 切换位置打印选项：清空预检缓存/结果与已准备产物，保留当前选择。
   * 预检与生成必须使用同一模式，重新生成前需要按新模式重新预检。
   */
  const chooseLocationPrint = (next: LabelLocationPrint) => {
    if (next === locationPrint) return;
    setLocationPrint(next);
    preflightCache.current = null;
    setPreflight(null);
    resetPrepared();
    setErrorText(null);
    setInfoText("位置显示方式已切换，预检结果已清除；当前选择保留，请重新预检。");
  };

  /** 切换类型筛选：清空选择与已准备产物（默认模板随类型重新解析）。 */
  const chooseEntityFilter = (next: BatchEntityFilter) => {
    setEntityFilter(next);
    if (next !== "all") {
      const explicit = templateId
        ? (templates.data?.items ?? []).find((item) => item.id === templateId)
        : undefined;
      if (explicit && explicit.kind !== next) setTemplateId(null);
    }
    if (selected.size > 0) setInfoText("筛选已变化，选择已清空，请重新勾选。");
    resetSelection();
    resetPrepared();
    setErrorText(null);
  };

  /** 切换范围/房间/柜子：清空选择（已选集合不跨筛选携带）。 */
  const chooseFilter = (apply: () => void) => {
    apply();
    if (selected.size > 0) setInfoText("筛选已变化，选择已清空，请重新勾选。");
    resetSelection();
    resetPrepared();
    setErrorText(null);
  };

  /** 筛选控件的回调：范围/房间/柜子/搜索变化时清空选择与已准备产物。 */
  const onScopeChange = (next: BatchScope) => chooseFilter(() => setScope(next));
  const onRoomChange = (next: string) =>
    chooseFilter(() => {
      setRoomId(next);
      setCabinetId("");
    });
  const onCabinetChange = (next: string) => chooseFilter(() => setCabinetId(next));
  const onQueryChange = (next: string) => chooseFilter(() => setQuery(next));

  /** 返回标签中心。 */
  const goBack = () => navigate("/labels");

  const toggle = (row: LabelEntityView) => {
    if (!isSelectableEntity(row) || batchRowTemplateMismatch(row, template)) return;
    const key = row.code?.id ?? "";
    resetPrepared();
    setPreflight(null);
    setInfoText(null);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else if (next.size < BATCH_MAX_SELECTION) next.add(key);
      return next;
    });
    rememberRow(row);
  };

  const pageSelectable = rows.filter(
    (row) => isSelectableEntity(row) && !batchRowTemplateMismatch(row, template),
  );
  const allPageSelected =
    pageSelectable.length > 0 && pageSelectable.every((row) => selected.has(row.code?.id ?? ""));

  const toggleAll = () => {
    resetPrepared();
    setPreflight(null);
    setInfoText(null);
    if (allPageSelected) {
      setSelected((current) => {
        const next = new Set(current);
        for (const row of pageSelectable) next.delete(row.code?.id ?? "");
        return next;
      });
    } else {
      const limitText = selectionLimitText(rows.length, selected.size + pageSelectable.length);
      if (limitText) {
        setErrorText(limitText);
        return;
      }
      setSelected((current) => {
        const next = new Set(current);
        for (const row of pageSelectable) {
          if (next.size >= BATCH_MAX_SELECTION) break;
          next.add(row.code?.id ?? "");
        }
        return next;
      });
      for (const row of pageSelectable) rememberRow(row);
    }
  };

  /** 显式预检（单在途；结果缓存 60s；请求始终携带当前模板，与生成同判定）。 */
  const runPreflight = async () => {
    if (codeIds.length === 0) return;
    if (!template) {
      setErrorText("模板还没有加载好，稍后再试。");
      return;
    }
    const key = `${codeIds.join(",")}|${template.id}|${locationPrint}`;
    const cached = preflightCache.current;
    if (cached && cached.key === key && Date.now() - cached.at < 60_000) {
      setPreflight(cached.result);
      return;
    }
    setBusy("preflight");
    setErrorText(null);
    setInfoText(null);
    try {
      const result = await dataSource.labelRenders.batchPreflight({
        codeIds,
        templateId: template.id,
        dryRun: true,
        locationPrint,
      });
      const preflightData = result.data as BatchPreflightResponse;
      setPreflight(preflightData);
      preflightCache.current = { key, result: preflightData, at: Date.now() };
    } catch (error) {
      noteRateLimit(error);
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
    }
  };

  /** 生成多页 PDF；apple 准备分享（两步手势），桌面直接下载后写记录。 */
  const generatePdf = async () => {
    if (pendingPdfRecord) {
      await retryPdfRecord();
      return;
    }
    if (codeIds.length === 0 || !template) return;
    if (!preflightOk) {
      setErrorText("先点「预检」，全部显示“可打印”后再生成。");
      return;
    }
    if (preparedPdf) {
      await sharePdf();
      return;
    }
    setBusy("pdf");
    setErrorText(null);
    setInfoText(null);
    const generation = generationRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const download = await dataSource.labelRenders.batchPdf(
        { codeIds, templateId: template.id, dryRun: false, locationPrint },
        { signal: controller.signal },
      );
      // 已取消：异步结果不得再写回准备态。
      if (generation !== generationRef.current) return;
      const payload: BatchPdfRecordPayload = {
        action: "exported",
        renderKey: download.renderKey,
        codeIds,
        templateId: template.id,
        locationPrint,
      };
      if (!apple) {
        saveBlob(download.blob, download.filename);
        const recorded = await writeBatchRecord(payload, `已下载 ${codeIds.length} 页 PDF`);
        if (recorded) {
          toast.show(`已导出 ${codeIds.length} 页 PDF`, { tone: "success" });
        } else {
          setPendingPdfRecord(payload);
        }
      } else {
        setPreparedPdf({
          blob: download.blob,
          filename: download.filename,
          renderKey: download.renderKey,
          codeIds,
          templateId: template.id,
          locationPrint,
        });
      }
    } catch (error) {
      if (controller.signal.aborted || generation !== generationRef.current) return;
      noteRateLimit(error);
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  };

  /** 分享已准备的多页 PDF：记录使用生成时快照的 codeIds/templateId/locationPrint。 */
  const sharePdf = async () => {
    if (!preparedPdf) return;
    setBusy("pdf");
    setErrorText(null);
    try {
      const file = new File([preparedPdf.blob], preparedPdf.filename, { type: "application/pdf" });
      const outcome = await shareFiles([file]);
      if (outcome === "shared") {
        const payload: BatchPdfRecordPayload = {
          action: "shared",
          renderKey: preparedPdf.renderKey ?? "",
          codeIds: preparedPdf.codeIds,
          ...(preparedPdf.templateId ? { templateId: preparedPdf.templateId } : {}),
          locationPrint: preparedPdf.locationPrint,
        };
        const recorded = await writeBatchRecord(payload, "已分享 PDF");
        setPreparedPdf(null);
        if (recorded) {
          toast.show("PDF 已分享，可以在汉码 App 里文档打印", { tone: "success" });
        } else {
          setPendingPdfRecord(payload);
        }
      } else if (outcome === "blocked") {
        setErrorText("分享没有成功。可以重试，或改用分批照片打印 / 桌面下载。");
      }
    } finally {
      setBusy(null);
    }
  };

  /**
   * 分批照片：逐张生成（60/分，串行，显式同一模板），每批 ≤9 张一次手势分享。
   *
   * @param startIndex 起始批次（默认当前批次；「重新开始」显式传 0）。
   */
  const preparePhotos = async (startIndex = photoBatchIndex) => {
    if (pendingPhotoRecord) {
      await retryPhotoRecord();
      return;
    }
    if (codeIds.length === 0 || !template) return;
    if (!preflightOk) {
      setErrorText("先点「预检」，全部显示“可打印”后再生成。");
      return;
    }
    const batch = photoBatches(codeIds)[startIndex] ?? [];
    if (batch.length === 0) {
      setInfoText("照片批次已经全部分享完成，点「重新开始分批照片」再打一轮。");
      return;
    }
    const generation = generationRef.current;
    setBusy("photos");
    setErrorText(null);
    setInfoText(null);
    setPreparedPhotoBatch(startIndex);
    setPhotoBatchIndex(startIndex);
    setPhotoProgress({ done: 0, total: batch.length });
    const photos: typeof preparedPhotos = [];
    try {
      for (const codeId of batch) {
        if (generation !== generationRef.current) return;
        const previewRow = selectedRows.get(codeId);
        const rowCodeId = previewRow?.code?.id ?? codeId;
        // 渲染与记录必须使用同一模板与位置模式：否则服务端重算 renderKey 不一致会 409。
        const download = await dataSource.labelRenders.png(rowCodeId, {
          scale: 2,
          templateId: template.id,
          locationPrint,
        });
        if (generation !== generationRef.current) return;
        photos.push({
          codeId: rowCodeId,
          blob: download.blob,
          filename: download.filename,
          renderKey: download.renderKey,
          contentType: download.contentType,
          templateId: template.id,
          locationPrint,
        });
        setPhotoProgress((current) => ({ ...current, done: current.done + 1 }));
      }
      setPreparedPhotos(photos);
    } catch (error) {
      if (generation !== generationRef.current) return;
      noteRateLimit(error);
      setErrorText(labelErrorText(error));
    } finally {
      setBusy(null);
    }
  };

  /** 分享已准备的照片批次；批次号、模板与位置模式来自准备时快照，记录与分享同源。 */
  const sharePhotos = async () => {
    if (preparedPhotos.length === 0) return;
    if (pendingPhotoRecord) {
      await retryPhotoRecord();
      return;
    }
    setBusy("photos");
    setErrorText(null);
    try {
      const files = preparedPhotos.map((photo) =>
        new File([photo.blob], photo.filename, { type: photo.contentType || "image/png" }),
      );
      const outcome = await shareFiles(files);
      if (outcome === "shared") {
        const payload: BatchPhotoRecordPayload = {
          items: preparedPhotos.map((photo) => ({
            codeId: photo.codeId,
            renderKey: photo.renderKey ?? "",
          })),
          ...(preparedPhotos[0]?.templateId ? { templateId: preparedPhotos[0].templateId } : {}),
          locationPrint: preparedPhotos[0]!.locationPrint,
        };
        const recorded = await writePhotoRecord(payload, "已分享这一批照片");
        if (!recorded) {
          // 分享已发生但记录失败：保留该批与记录重试出口，不显示成功、不推进批次。
          setPendingPhotoRecord(payload);
          return;
        }
        const batchIndex = preparedPhotoBatch;
        toast.show(`第 ${batchIndex + 1} 批已分享`, { tone: "success" });
        setPreparedPhotos([]);
        setPhotoBatchIndex(batchIndex + 1);
      } else if (outcome === "blocked") {
        setErrorText("分享没有成功，可以重试这一批。");
      }
    } finally {
      setBusy(null);
    }
  };

  /** 写批量 PDF 记录（batch renderKey；成功/失败都不伪造成功状态）。 */
  const writeBatchRecord = async (
    payload: BatchPdfRecordPayload,
    successText: string,
  ): Promise<boolean> => {
    if (!payload.renderKey) {
      setErrorText("标签内容没有生成完整，记录失败。请重新生成。");
      return false;
    }
    try {
      await printMutation.mutateAsync({
        action: payload.action,
        variant: "batch_pdf",
        ...(payload.templateId ? { templateId: payload.templateId } : {}),
        locationPrint: payload.locationPrint,
        codeIds: payload.codeIds,
        renderKey: payload.renderKey,
      });
      return true;
    } catch (error) {
      noteRateLimit(error);
      setErrorText(`${successText}，但记录失败。${labelErrorText(error)}`);
      return false;
    }
  };

  /** 写照片批次记录（逐码 renderKey + 同批模板）。 */
  const writePhotoRecord = async (
    payload: BatchPhotoRecordPayload,
    successText: string,
  ): Promise<boolean> => {
    try {
      await printMutation.mutateAsync({
        action: "shared",
        variant: "png_2x",
        ...(payload.templateId ? { templateId: payload.templateId } : {}),
        locationPrint: payload.locationPrint,
        items: payload.items,
      });
      return true;
    } catch (error) {
      noteRateLimit(error);
      setErrorText(`${successText}，但记录失败。${labelErrorText(error)}`);
      return false;
    }
  };

  /** 记录失败后重试 PDF 记录（不重新生成、不重复下载/分享）。 */
  const retryPdfRecord = async () => {
    if (!pendingPdfRecord) return;
    setBusy("record");
    setErrorText(null);
    try {
      const payload = pendingPdfRecord;
      const recorded = await writeBatchRecord(
        payload,
        payload.action === "exported" ? "已下载 PDF" : "已分享 PDF",
      );
      if (recorded) {
        setPendingPdfRecord(null);
        toast.show("记录已补写", { tone: "success" });
      }
    } finally {
      setBusy(null);
    }
  };

  /** 记录失败后重试照片记录（不重复分享、不换批）。 */
  const retryPhotoRecord = async () => {
    if (!pendingPhotoRecord) return;
    setBusy("record");
    setErrorText(null);
    try {
      const payload = pendingPhotoRecord;
      const recorded = await writePhotoRecord(payload, "已分享这一批照片");
      if (recorded) {
        const batchIndex = preparedPhotoBatch;
        setPendingPhotoRecord(null);
        toast.show(`第 ${batchIndex + 1} 批已分享并记录`, { tone: "success" });
        setPreparedPhotos([]);
        setPhotoBatchIndex(batchIndex + 1);
      }
    } finally {
      setBusy(null);
    }
  };

  /**
   * 取消当前生成：只丢弃未完成的准备产物与错误文案；
   * 已真实分享/下载、只差记录写入的载荷保留（不能因取消而丢掉重试出口）。
   */
  const cancel = () => {
    generationRef.current += 1;
    abortRef.current?.abort();
    setBusy(null);
    setPreparedPdf(null);
    setPreparedPhotos([]);
    setPhotoProgress({ done: 0, total: 0 });
    setErrorText(null);
    setInfoText("已取消这次生成；已完成的分享与待补写的记录不受影响。");
  };

  const photoBatchesCount = photoBatches(codeIds).length;
  /** 全部照片批次已完成：仍需可重新开始，不能把次操作永久禁用。 */
  const photoAllDone = photoBatchesCount > 0 && photoBatchIndex >= photoBatchesCount;

  /** 取消已准备的多页 PDF；已分享/已下载待补写的记录不受影响。 */
  const cancelPreparedPdf = () => setPreparedPdf(null);

  /** 取消当前已准备照片批次（含待补写的记录出口）。 */
  const cancelPreparedPhotos = () => {
    setPreparedPhotos([]);
    setPendingPhotoRecord(null);
    setErrorText(null);
  };

  /** 分批照片次操作：全部完成时重置索引并从第 1 批开始；否则分享已有批次或准备下一批。 */
  const handlePhotosAction = () => {
    if (photoAllDone) {
      // 全部批次完成不是终点：显式重置索引后从第 1 批重新开始。
      setPhotoBatchIndex(0);
      setPreparedPhotos([]);
      setErrorText(null);
      setInfoText("照片批次已重新开始，从第 1 批开始。");
      void preparePhotos(0);
      return;
    }
    if (preparedPhotos.length > 0) void sharePhotos();
    else void preparePhotos();
  };

  return {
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
  };
}
