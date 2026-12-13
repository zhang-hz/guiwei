/**
 * BatchPrintPanel：批量打印页（筛选 → 勾选 → 显式预检 → 生成多页 PDF / 分批照片）。
 *
 * 主路径：iPhone/iPad 生成单份多页 PDF（≤100 页）→ 两步分享 → 汉码 App 文档打印；
 * 桌面：下载 PDF 后写 exported。次路径：分批照片（每批 ≤9 张）逐批分享，成功批次不回滚。
 *
 * 约束（设计 §10.5 / K24）：
 * - 一次批量只能用同一模板：dryRun / 生成 / 照片渲染 / 记录请求都显式携带当前模板 id，
 *   行类型与模板 kind 不一致时不可勾选（按类型分开批量），预检与生成同一判定；
 * - 选中变化不自动 dryRun；点「预检」才请求，结果缓存 60s（选择集合 + 模板）；
 *   选中集合或模板变化 → 预检结果立即失效回「未预检」，不保留旧 chips；
 * - 只有 active 码实体可勾选；无码/已停用行禁用并给出口；
 * - 全部选中项可打印才允许生成（客户端门禁与服务端 422 同口径）；429 按 Retry-After 暂停，
 *   到期自动恢复；
 * - 分批照片的批次索引随选择/模板/筛选变化重置；每批分享前以准备时批次快照为准；
 *   全部批次完成后显示完成态并可重新开始（不出现永久禁用）；
 * - 渲染/生成纯读 0 写；记录只在字节返回并完成分享/下载后写入；记录失败保持失败态可重试，
 *   不显示成功 Toast。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  BatchPreflightResponse,
  LabelEntityView,
  LabelTemplateKind,
  LocationTreeResponse,
} from "@guiwei/shared";

import { useDataSource } from "../../../data/datasource/context";
import { isAppError } from "../../../data/http/app-error";
import { QK, STALE_TIMES, useReadQuery } from "../../../data/index";
import { useOnlineStatus } from "../../../data/query/use-online-status";
import { usePlatformNavigate } from "../../../platform/usePlatformNavigate";
import { useToast } from "../../../app/providers/ToastProvider";
import { ActionBar } from "../../../components/layout/ActionBar";
import { labelErrorText } from "../../codes/model";
import { useCodesPageQuery } from "../../codes/queries";
import { useLabelTemplatesQuery } from "../queries";
import { useCreateLabelPrintMutation } from "../mutations";
import {
  BATCH_MAX_SELECTION,
  batchRowTemplateMismatch,
  isSelectableEntity,
  photoBatchText,
  photoBatches,
  preflightAllPrintable,
  preflightChips,
  resolveBatchTemplate,
  selectionLimitText,
  type BatchEntityFilter,
  type BatchScope,
} from "../model";
import { isAppleMobile, saveBlob, shareFiles } from "../file-actions";
import { BatchEntityList } from "./BatchEntityList";
import { BatchFilters } from "./BatchFilters";
import styles from "./labels.module.css";
import { Button, ChipButton } from "../../../components/ui";

export interface BatchPrintPanelProps {
  canWrite: boolean;
}

/** 批量 PDF 记录载荷：真实下载/分享完成后写入；失败时保留以便只重试记录。 */
interface BatchPdfRecordPayload {
  action: "exported" | "shared";
  renderKey: string;
  codeIds: string[];
  templateId?: string;
}

/** 批量照片记录载荷：逐码 renderKey + 本次批次模板（记录失败可只重试记录）。 */
interface BatchPhotoRecordPayload {
  items: Array<{ codeId: string; renderKey: string }>;
  templateId?: string;
}

/** 渲染批量打印页内容。 */
export function BatchPrintPanel({ canWrite }: BatchPrintPanelProps) {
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
  const [preflight, setPreflight] = useState<BatchPreflightResponse | null>(null);
  const [busy, setBusy] = useState<"preflight" | "pdf" | "photos" | "record" | null>(null);
  /** 已准备的多页 PDF：携带生成时的 codeIds/templateId 快照，分享与记录同源。 */
  const [preparedPdf, setPreparedPdf] = useState<{
    blob: Blob;
    filename: string;
    renderKey: string | null;
    codeIds: string[];
    templateId?: string;
  } | null>(null);
  /** 已准备的照片批次：逐张携带生成时 templateId 快照。 */
  const [preparedPhotos, setPreparedPhotos] = useState<
    Array<{
      codeId: string;
      blob: Blob;
      filename: string;
      renderKey: string | null;
      contentType: string;
      templateId?: string;
    }>
  >([]);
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
  const chips = preflightChips(preflight);
  const preflightOk = preflightAllPrintable(preflight, codeIds.length);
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
    const key = `${codeIds.join(",")}|${template.id}`;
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
        { codeIds, templateId: template.id, dryRun: false },
        { signal: controller.signal },
      );
      // 已取消：异步结果不得再写回准备态。
      if (generation !== generationRef.current) return;
      const payload: BatchPdfRecordPayload = {
        action: "exported",
        renderKey: download.renderKey,
        codeIds,
        templateId: template.id,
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

  /** 分享已准备的多页 PDF：记录使用生成时快照的 codeIds/templateId。 */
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
        // 渲染与记录必须使用同一模板：否则服务端重算 renderKey 不一致会 409 且记录不写入。
        const download = await dataSource.labelRenders.png(rowCodeId, {
          scale: 2,
          templateId: template.id,
        });
        if (generation !== generationRef.current) return;
        photos.push({
          codeId: rowCodeId,
          blob: download.blob,
          filename: download.filename,
          renderKey: download.renderKey,
          contentType: download.contentType,
          templateId: template.id,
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

  /** 分享已准备的照片批次；批次号与模板来自准备时快照，记录与分享同源。 */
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
        templateItems={templates.data?.items ?? []}
        templatesError={templates.isError}
        rooms={tree.data?.rooms ?? []}
        onRetryTemplates={() => void templates.refetch()}
        onEntityFilter={chooseEntityFilter}
        onScope={(next) => chooseFilter(() => setScope(next))}
        onRoom={(next) =>
          chooseFilter(() => {
            setRoomId(next);
            setCabinetId("");
          })
        }
        onCabinet={(next) => chooseFilter(() => setCabinetId(next))}
        onQuery={(next) => chooseFilter(() => setQuery(next))}
        onTemplate={chooseTemplate}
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
          <ChipButton
            tone="preflight"
            onClick={() => {
              resetSelection();
              resetPrepared();
              setErrorText(null);
            }}
          >
            清空选择
          </ChipButton>
        )}
      </div>

      {preflight && !preflightOk && (
        <p className={styles.inlineNote} role="status" data-testid="batch-preflight-blocked">
          有不可打印或需调整的标签（其中可能包含模板类型不一致的行）：请按提示调整，或按类型分开批量后重新预检，再生成。
        </p>
      )}
      {infoText && (
        <p className={styles.inlineNote} role="status" data-testid="batch-info">
          {infoText}
        </p>
      )}
      {errorText && (
        <p className={styles.inlineNoteError} role="alert" data-testid="batch-error">
          {errorText}
        </p>
      )}

      <BatchEntityList
        entityFilter={entityFilter}
        rows={rows}
        selected={selected}
        template={template}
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
        onBack={() => navigate("/labels")}
      />

      {preparedPdf && (
        <div className={styles.sheetSection}>
          <p className={styles.progressText}>PDF 已准备好（{preparedPdf.codeIds.length} 页），再点一次分享。</p>
          <ActionBar
            primary={{
              label: "分享 PDF 文档",
              onClick: () => void sharePdf(),
              busy: busy === "pdf",
              testId: "batch-share-pdf",
            }}
            secondary={{ label: "取消", onClick: () => setPreparedPdf(null) }}
          />
        </div>
      )}

      {preparedPhotos.length > 0 && (
        <div className={styles.sheetSection}>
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
              onClick: () => {
                setPreparedPhotos([]);
                setPendingPhotoRecord(null);
                setErrorText(null);
              },
            }}
          />
        </div>
      )}

      {!preparedPdf && preparedPhotos.length === 0 && (
        <div className={styles.sheetSection}>
          {photoAllDone && (
            <p className={styles.inlineNote} role="status" data-testid="batch-photos-done">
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
                    onClick: () => {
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
                    },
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

