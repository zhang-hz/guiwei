/**
 * 导入导出 · 导入页签：选择/拖拽 CSV → 本地预检（大小/类型/表头/行数/内容指纹）→
 * 二段式上传（创建会话 + 原始字节流，带进度与取消）→ 服务端预览（映射/错误/警告）→
 * 应用（逐行结果 + 批次）→ 批次回滚。
 *
 * 数据复用（不重写业务规则）：
 * - 本地预检：`features/admin/csv.ts` + `./model` 的 `checkImportFile`/`readCsvPrecheck`；
 * - 内容指纹：`sha256Hex`（Web Crypto）；上传会话/字节流由 `DataSource.admin` 提供；
 * - 预览/应用/回滚：`features/admin/mutations`（幂等键与重放由 mutation 内建）。
 *
 * 边界：
 * - 服务端以实际字节/MIME/行数裁决；客户端预检只提前拒绝明显问题；
 * - 上传取消会调用 abort 端点；失败保留已创建会话信息，重试从头开始（不复用旧会话内容）；
 * - 预览有字段错误时禁止应用；回滚只回滚导入后未修改的物品（服务端报告跳过行）。
 */
import { useCallback, useMemo, useRef, useState } from "react";
import type { AdminImportUploadResponse, ImportPreviewResponse } from "@guiwei/shared";

import { Badge, Banner } from "../../../components/layout";
import { Icon } from "../../../lib/icons";
import { sha256Hex, useOnlineStatus } from "../../../data/index";
import { useDataSource } from "../../../data/datasource/context";
import { adminToast, useAdminStatus, useRegisterAdminCommands } from "../../app/admin-runtime";
import { describeAdminError } from "../../../features/admin/model";
import {
  useAbortImportUploadMutation,
  useApplyImportMutation,
  useCreateImportUploadMutation,
  usePreviewImportMutation,
  useRollbackImportMutation,
} from "../../../features/admin/mutations";
import { useImportTemplateQuery } from "../../../features/admin/queries";
import {
  CSV_FILE_ACCEPT,
  IMPORT_UPLOAD_CAPABILITY_TEXT,
  canApplyPreview,
  canRollbackImport,
  checkImportFile,
  csvPrecheckSummary,
  formatBytes,
  importApplySummary,
  importPhaseText,
  importPreviewSummary,
  importResultText,
  importRollbackText,
  importStepOf,
  importUploadProgressText,
  readCsvPrecheck,
  verifyUploadedFile,
  type ImportStep,
  type ImportUploadPhase,
  type LocalCsvFile,
} from "./model";
import styles from "../../../components/screens/AdminExchange.module.css";

/** 行内反馈。 */
interface ImportFeedback {
  tone: "error" | "notice";
  text: string;
}

/** 已上传文件信息（预览/应用入参）。 */
interface UploadedFile {
  fileId: string;
  contentHash: string;
  sizeBytes: number;
  filename: string;
  uploadId: string;
}

const STEPS: readonly { step: ImportStep; label: string }[] = [
  { step: 1, label: "选择文件" },
  { step: 2, label: "上传与预检" },
  { step: 3, label: "服务端预览" },
  { step: 4, label: "应用与回滚" },
];

/** 导入页签。 */
export default function ExchangeImportTab() {
  const dataSource = useDataSource();
  const online = useOnlineStatus();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<ImportUploadPhase>("idle");
  const [local, setLocal] = useState<LocalCsvFile | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploaded, setUploaded] = useState<UploadedFile | null>(null);
  const [uploadSession, setUploadSession] = useState<AdminImportUploadResponse | null>(null);
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [feedback, setFeedback] = useState<ImportFeedback | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);

  const template = useImportTemplateQuery(true);
  const createUpload = useCreateImportUploadMutation();
  const abortUpload = useAbortImportUploadMutation();
  const preview = usePreviewImportMutation();
  const apply = useApplyImportMutation();
  const rollback = useRollbackImportMutation();

  const precheck = local ? csvPrecheckSummary(local.check, local.header) : null;
  const previewData: ImportPreviewResponse | null = preview.data ?? null;
  const previewSummary = previewData ? importPreviewSummary(previewData) : null;
  const applySummary = apply.data ? importApplySummary(apply.data) : null;
  const applyGate = canApplyPreview(previewData);
  const rollbackGate = canRollbackImport({
    batchId: applySummary?.batchId ?? null,
    online,
    pending: rollback.isPending,
  });
  const step = importStepOf(phase, Boolean(previewData));
  const busy =
    phase === "reading" ||
    phase === "uploading" ||
    createUpload.isPending ||
    preview.isPending ||
    apply.isPending;

  const resetFlow = useCallback(() => {
    setLocal(null);
    setSelectedFile(null);
    setUploaded(null);
    setUploadSession(null);
    setProgress(null);
    setPhase("idle");
    setFeedback(null);
    preview.reset();
    apply.reset();
    rollback.reset();
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, [preview, apply, rollback]);

  /** 本地选择：类型/大小校验 → 读取文本做表头预检 → 计算 sha256。 */
  const selectFile = useCallback(
    async (file: File) => {
      preview.reset();
      apply.reset();
      rollback.reset();
      setUploaded(null);
      setUploadSession(null);
      setProgress(null);
      setFeedback(null);
      const check = checkImportFile({ name: file.name, type: file.type, size: file.size });
      if (!check.ok) {
        setLocal(null);
        setPhase("failed");
        setFeedback({ tone: "error", text: check.reason ?? "文件不可用。" });
        return;
      }
      setPhase("reading");
      try {
        const text = await file.text();
        const { header, check: csvCheck } = readCsvPrecheck(text);
        const contentHash = await sha256Hex(file);
        setLocal({ name: file.name, contentHash, check: csvCheck, header });
        setSelectedFile(file);
        setPhase("idle");
        if (!csvCheck.usable) {
          setFeedback({ tone: "error", text: "CSV 本地预检未通过，请先修正标出的行后再上传。" });
        }
      } catch (error) {
        setLocal(null);
        setPhase("failed");
        setFeedback({
          tone: "error",
          text: error instanceof Error ? `读取 CSV 失败：${error.message}` : "读取 CSV 失败。",
        });
      }
    },
    [preview, apply, rollback],
  );

  /** 上传并自动预览：创建会话 → 写入字节（进度/可取消）→ 校验指纹 → 服务端预览。 */
  const uploadAndPreview = useCallback(async () => {
    if (!local) {
      setFeedback({ tone: "error", text: "先选择 CSV 文件。" });
      return;
    }
    if (!online) {
      setFeedback({ tone: "error", text: "当前离线，上传与预览需要联网。" });
      return;
    }
    const file = selectedFile;
    if (!file) {
      setFeedback({ tone: "error", text: "文件内容不可用，请重新选择 CSV。" });
      return;
    }
    setFeedback(null);
    setPhase("uploading");
    setProgress({ loaded: 0, total: 0 });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const session = await createUpload.mutateAsync({
        filename: local.name,
        sizeBytes: file.size,
        sha256: local.contentHash,
      });
      setUploadSession(session);
      const blob = file;
      const completed = await dataSource.admin.importContentWriter(session.contentUrl, blob, {
        onProgress: (loaded, total) => setProgress({ loaded, total }),
        signal: controller.signal,
      });
      const verify = verifyUploadedFile({
        localHash: local.contentHash,
        localSize: blob.size,
        fileName: local.name,
        uploaded: completed,
      });
      if (!verify.ok) {
        setPhase("failed");
        setFeedback({ tone: "error", text: verify.reason ?? "上传校验未通过。" });
        return;
      }
      setUploaded({
        fileId: completed.fileId,
        contentHash: completed.contentHash,
        sizeBytes: completed.sizeBytes,
        filename: completed.filename,
        uploadId: session.uploadId,
      });
      setPhase("previewing");
      const previewResult = await preview.mutateAsync({ fileId: completed.fileId });
      setPhase("previewed");
      if (previewResult.errors.length > 0) {
        setFeedback({
          tone: "error",
          text: `预览发现 ${previewResult.errors.length} 个字段错误，修正 CSV 后重新上传。`,
        });
      } else {
        setFeedback({ tone: "notice", text: `预览通过：${previewResult.rowCount} 行可以导入。` });
        adminToast.info("预览通过", `共 ${previewResult.rowCount} 行等待确认。`);
      }
    } catch (error) {
      const aborted =
        error instanceof Error && (error.name === "AbortError" || error.message.includes("取消"));
      if (aborted) {
        setPhase("canceled");
        setFeedback({ tone: "notice", text: "已取消上传；服务器上的上传会话已作废。" });
        adminToast.info("已取消上传");
      } else {
        setPhase("failed");
        const text = describeAdminError(error);
        setFeedback({ tone: "error", text });
        adminToast.error("上传或预览失败", text);
      }
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }, [local, selectedFile, online, createUpload, dataSource, preview]);

  /** 取消上传：abort 字节流并显式作废会话。 */
  const cancelUpload = useCallback(() => {
    abortRef.current?.abort();
    const session = uploadSession;
    if (session) {
      abortUpload.mutate({ uploadId: session.uploadId });
    }
  }, [abortUpload, uploadSession]);

  const runApply = useCallback(() => {
    if (!uploaded) return;
    if (!online) {
      setFeedback({ tone: "error", text: "当前离线，应用导入需要联网。" });
      return;
    }
    setFeedback(null);
    setPhase("applying");
    apply.mutate(
      { fileId: uploaded.fileId, contentHash: uploaded.contentHash },
      {
        onSuccess: (result) => {
          const summary = importApplySummary(result);
          setPhase("applied");
          setFeedback({
            tone: result.data.failed === 0 ? "notice" : "error",
            text: importResultText(summary),
          });
          adminToast[result.data.failed === 0 ? "success" : "error"](
            result.replayed ? "重复提交，本次未写入" : "导入完成",
            `成功 ${result.data.succeeded} 行，失败 ${result.data.failed} 行。`,
          );
        },
        onError: (error) => {
          setPhase("failed");
          const text = describeAdminError(error);
          setFeedback({ tone: "error", text });
          adminToast.error("应用导入失败", text);
        },
      },
    );
  }, [apply, online, uploaded]);

  const runRollback = useCallback(() => {
    if (!applySummary?.batchId) return;
    rollback.mutate(
      { batchId: applySummary.batchId },
      {
        onSuccess: (result) => {
          setFeedback({ tone: "notice", text: importRollbackText(result) });
          adminToast.info("批次回滚完成", importRollbackText(result));
        },
        onError: (error) => {
          const text = describeAdminError(error);
          setFeedback({ tone: "error", text });
          adminToast.error("回滚失败", text);
        },
      },
    );
  }, [applySummary?.batchId, rollback]);

  /** 下载模板：取服务端样例 CSV 生成 Blob（浏览器下载，不依赖额外端点）。 */
  const downloadTemplate = useCallback(async () => {
    try {
      const result = await template.refetch();
      const data = result.data;
      if (!data) return;
      const blob = new Blob([data.sampleCsv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `物品导入模板-v${data.version}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
      adminToast.success("模板已下载");
    } catch (error) {
      setFeedback({ tone: "error", text: describeAdminError(error) });
    }
  }, [template]);

  useRegisterAdminCommands(
    useMemo(
      () => [
        {
          id: "import-select",
          label: "选择 CSV 文件",
          group: "操作",
          icon: "upload" as const,
          keywords: "导入 CSV 选择文件 上传",
          run: () => fileInputRef.current?.click(),
        },
        {
          id: "import-upload",
          label: "上传并预览",
          group: "操作",
          icon: "upload" as const,
          keywords: "上传 预览 导入",
          disabled: !local || !online || busy,
          hint: !local ? "先选择文件" : !online ? "离线不可上传" : undefined,
          run: () => void uploadAndPreview(),
        },
        {
          id: "import-apply",
          label: "应用导入",
          group: "操作",
          icon: "check" as const,
          keywords: "应用 导入 写入",
          disabled: !applyGate.ok || busy,
          hint: applyGate.reason ?? undefined,
          run: runApply,
        },
      ],
      [applyGate.ok, applyGate.reason, busy, local, online, runApply, uploadAndPreview],
    ),
  );

  useAdminStatus(
    useMemo(
      () => ({
        count: precheck
          ? `CSV ${precheck.rowCount} 行 · 预检问题 ${precheck.issueCount} 个`
          : "尚未选择 CSV 文件",
        loading: busy,
        sync: !online ? "offline" : undefined,
      }),
      [precheck, busy, online],
    ),
  );

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) void selectFile(file);
  };

  return (
    <div className="adm-exchange__tab" data-testid="admin-import">
      {!online && (
        <div className="adm-inline-notice" data-testid="admin-offline">
          离线 · 只读 — 本地文件预检仍可进行，上传/预览/应用需要联网。
        </div>
      )}

      <Banner
        role="note"
        icon="shield"
        title="导入方式"
        caption={IMPORT_UPLOAD_CAPABILITY_TEXT}
        testId="admin-import-capability-note"
      />

      <ol className="adm-exchange__steps" aria-label="导入步骤" data-testid="admin-import-steps">
        {STEPS.map((entry) => (
          <li
            key={entry.step}
            className="adm-exchange__step"
            data-active={step === entry.step ? "1" : undefined}
            data-done={step > entry.step ? "1" : undefined}
          >
            <span className="adm-exchange__step-index">{entry.step}</span>
            {entry.label}
          </li>
        ))}
      </ol>

      {feedback && (
        <Banner
          role={feedback.tone === "error" ? "alert" : "status"}
          icon={feedback.tone === "error" ? "close" : "check"}
          title={feedback.tone === "error" ? "操作失败" : "操作结果"}
          caption={feedback.text}
          testId="admin-import-feedback"
        />
      )}

      <section className="card adm-exchange__panel" aria-label="1. 选择 CSV 文件">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>1. 选择 CSV 文件</h3>
            <p className={styles.hint}>
              支持 .csv / text/csv，单个文件 ≤ 100 MiB；本地先校验表头与行数，上传后服务端再按实际字节校验
              SHA-256。
            </p>
          </div>
          <div className="adm-exchange__actions">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setTemplateOpen((open) => !open)}
              data-testid="admin-import-template-toggle"
            >
              <Icon name="download" size={14} strokeWidth={2} />
              模板与字段说明
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => void downloadTemplate()}
              disabled={template.isFetching}
              data-testid="admin-import-template-download"
            >
              下载模板
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              data-testid="admin-import-file"
            >
              <Icon name="upload" size={14} strokeWidth={2} />
              选择 CSV 文件
            </button>
            {(local || uploaded) && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => (busy ? undefined : resetFlow())}
                disabled={busy}
                data-testid="admin-import-clear"
              >
                重新开始
              </button>
            )}
          </div>
        </header>

        <input
          ref={fileInputRef}
          type="file"
          accept={CSV_FILE_ACCEPT}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void selectFile(file);
          }}
          data-testid="admin-import-file-input"
        />

        {templateOpen && (
          <div className="adm-exchange__template" data-testid="admin-import-template">
            {template.isPending && <p className={styles.hint}>正在读取模板…</p>}
            {template.isError && (
              <p className={styles.dangerText} role="alert">
                模板读取失败：{describeAdminError(template.error)}
              </p>
            )}
            {template.data && (
              <>
                <p className={styles.hint}>
                  模板版本 v{template.data.version} · 最多 {template.data.maxRows} 行 · 单文件 ≤{" "}
                  {formatBytes(template.data.maxBytes)} · 编码 {template.data.encoding}
                </p>
                <ul className="adm-exchange__columns" aria-label="导入模板列">
                  {template.data.columns.map((column) => (
                    <li key={column.name} className="adm-exchange__column">
                      <span className="adm-exchange__column-name">
                        {column.name}
                        {column.required ? <Badge tone="warning">必填</Badge> : <Badge>可选</Badge>}
                      </span>
                      <span className="adm-exchange__column-desc">{column.description}</span>
                      <span className="adm-exchange__column-example">示例：{column.example}</span>
                    </li>
                  ))}
                </ul>
                <ul className={styles.issues}>
                  {template.data.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}

        <div
          className="adm-exchange__dropzone"
          data-active={dragActive ? "1" : undefined}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={onDrop}
          data-testid="admin-import-dropzone"
        >
          <Icon name="upload" size={20} strokeWidth={1.8} />
          <span>把 CSV 拖到这里，或点「选择 CSV 文件」</span>
          <span className={styles.hint}>UTF-8（可带 BOM）；空文件与超过 100 MiB 会被拒绝</span>
        </div>

        {local && (
          <div className={`adm-exchange__file ${styles.file}`} data-testid="admin-import-local-file">
            <div className="adm-exchange__file-head">
              <span className={`adm-exchange__file-name ${styles.fileName}`}>{local.name}</span>
              <span className={styles.hint}>表头 {local.header.join(" / ") || "（空）"}</span>
            </div>
            <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
              <span>行数 {local.check.rowCount}</span>
              <span>预检问题 {local.check.issues.length}</span>
              <span className={styles.mono}>sha256 {local.contentHash.slice(0, 16)}…</span>
              <span className={local.check.usable ? "badge badge--green" : "badge badge--danger"}>
                {local.check.usable ? "预检通过" : "预检未通过"}
              </span>
            </div>
            {local.check.issues.length > 0 && (
              <ul className={`adm-exchange__issues ${styles.issues}`} data-testid="admin-import-local-errors">
                {local.check.issues.slice(0, 8).map((issue) => (
                  <li key={`${issue.row}-${issue.field}-${issue.message}`}>
                    第 {issue.row} 行 · {issue.field}：{issue.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="card adm-exchange__panel" aria-label="2. 上传与预检">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>2. 上传与预检</h3>
            <p className={styles.hint}>
              二段式上传：先创建上传会话，再写入 text/csv 字节流；服务端以实际大小与 SHA-256 裁决。
              可随时取消，取消后会话作废。
            </p>
          </div>
          <div className="adm-exchange__actions">
            {busy && phase === "uploading" && (
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={cancelUpload}
                data-testid="admin-import-cancel"
              >
                取消上传
              </button>
            )}
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => void uploadAndPreview()}
              disabled={!local || !online || busy || (local !== null && !local.check.usable)}
              title={
                !local
                  ? "先选择 CSV 文件"
                  : !online
                    ? "当前离线，上传需要联网"
                    : !local.check.usable
                      ? "本地预检未通过，先修正 CSV"
                      : "上传并请求服务端预览"
              }
              data-testid="admin-import-upload"
            >
              {busy && phase !== "applying" ? "正在上传…" : "上传并预览"}
            </button>
          </div>
        </header>

        <p className={styles.hint} data-testid="admin-import-phase">
          {importPhaseText(phase)}
        </p>

        {progress && (
          <div className="adm-exchange__progress" data-testid="admin-import-progress">
            <div className="adm-exchange__progress-track" aria-hidden="true">
              <span
                className="adm-exchange__progress-fill"
                style={{
                  width: `${
                    progress.total > 0
                      ? Math.min(100, Math.round((progress.loaded / progress.total) * 100))
                      : 12
                  }%`,
                }}
              />
            </div>
            <span className={styles.hint}>{importUploadProgressText(progress.loaded, progress.total)}</span>
          </div>
        )}

        {uploaded && (
          <div className={`adm-exchange__result ${styles.result}`} data-testid="admin-import-uploaded">
            <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
              <span className={styles.mono}>fileId {uploaded.fileId}</span>
              <span className={styles.mono}>sha256 {uploaded.contentHash.slice(0, 16)}…</span>
              <span>{formatBytes(uploaded.sizeBytes)}</span>
              <span className="badge badge--green">已上传并校验</span>
            </div>
          </div>
        )}

        {previewSummary && (
          <div className={`adm-exchange__result ${styles.result}`} data-testid="admin-import-preview-result">
            <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
              <span>行数 {previewSummary.rowCount}</span>
              <span>有效 {previewSummary.validRows}</span>
              <span>错误 {previewSummary.errorCount}</span>
              <span>警告 {previewSummary.warningCount}</span>
              <span className={previewSummary.errorCount === 0 ? "badge badge--green" : "badge badge--warn"}>
                {previewSummary.errorCount === 0 ? "可应用" : "需修正"}
              </span>
            </div>

            {previewData && previewData.mapping.length > 0 && (
              <ul className="adm-exchange__columns" aria-label="列映射">
                {previewData.mapping.map((entry) => (
                  <li key={entry.source} className="adm-exchange__column">
                    <span className="adm-exchange__column-name">
                      {entry.source} → {entry.target ?? "未识别（忽略）"}
                    </span>
                    {entry.note && <span className="adm-exchange__column-desc">{entry.note}</span>}
                  </li>
                ))}
              </ul>
            )}

            {previewData && previewData.errors.length > 0 && (
              <ul className={`adm-exchange__issues ${styles.issues}`} data-testid="admin-import-errors">
                {previewData.errors.slice(0, 12).map((error) => (
                  <li key={`${error.row}-${error.field}-${error.message}`}>
                    第 {error.row} 行 · {error.field}：{error.message}
                  </li>
                ))}
              </ul>
            )}
            {previewSummary.warningLines.length > 0 && (
              <ul className={`adm-exchange__issues ${styles.issues}`} data-testid="admin-import-warnings">
                {previewSummary.warningLines.slice(0, 12).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {preview.isError && (
          <p className={styles.dangerText} role="alert" data-testid="admin-import-preview-error">
            预览失败：{describeAdminError(preview.error)}
          </p>
        )}
      </section>

      <section className="card adm-exchange__panel" aria-label="3. 应用导入">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>3. 应用导入</h3>
            <p className={styles.hint}>
              应用按行独立事务写入并返回逐行结果；同一文件重复提交不会重复写入。应用成功后可按批次回滚。
            </p>
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={runApply}
            disabled={!applyGate.ok || !online || busy}
            title={applyGate.reason ?? "应用导入"}
            data-testid="admin-import-apply"
          >
            {apply.isPending ? "正在导入…" : "应用导入"}
          </button>
        </header>

        {!applyGate.ok && <p className={styles.hint} data-testid="admin-import-apply-blocked">{applyGate.reason}</p>}

        {apply.isError && (
          <p className={styles.dangerText} role="alert" data-testid="admin-import-apply-error">
            应用失败：{describeAdminError(apply.error)}
          </p>
        )}

        {applySummary && (
          <div className={`adm-exchange__result ${styles.result}`} data-testid="admin-import-result">
            <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
              <span>
                成功 {applySummary.succeeded} / {applySummary.total} 行
              </span>
              <span>失败 {applySummary.failed} 行</span>
              <span className={styles.mono}>批次 {applySummary.batchId}</span>
              {applySummary.replayed && (
                <span className="badge badge--warn" data-testid="admin-import-replay">
                  重复提交，未写入
                </span>
              )}
              <span className={applySummary.failed === 0 ? "badge badge--green" : "badge badge--danger"}>
                {applySummary.failed === 0 ? "全部成功" : "部分/全部失败"}
              </span>
            </div>

            <ul className="adm-exchange__result-rows" role="list" aria-label="导入逐行结果">
              {(apply.data?.data.items ?? []).map((row) => (
                <li
                  className={`adm-exchange__result-row ${styles.resultRow}`}
                  key={row.index}
                  data-testid={`admin-import-row-${row.index}`}
                >
                  <span className={styles.mono}>行 {row.index + 1}</span>
                  <span className={row.ok ? "badge badge--green" : "badge badge--danger"}>
                    {row.ok ? "成功" : "失败"}
                  </span>
                  <span className={`adm-exchange__result-reason ${styles.resultReason}`}>
                    {row.message ?? row.code ?? "—"}
                  </span>
                </li>
              ))}
            </ul>

            {applySummary.failedRows.length > 0 && (
              <div className={`adm-exchange__failed ${styles.failed}`} role="alert">
                <span className="state-banner__title">失败行原因</span>
                <ul className={`adm-exchange__issues ${styles.issues}`}>
                  {applySummary.failedRows.map((row) => (
                    <li key={row.index}>
                      第 {row.index + 1} 行（{row.itemId}）：{row.message ?? row.code ?? "服务端未返回原因"}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="adm-exchange__actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                disabled={!rollbackGate.ok}
                title={rollbackGate.reason ?? "回滚该导入批次"}
                onClick={runRollback}
                data-testid="admin-import-rollback"
              >
                {rollback.isPending ? "正在回滚…" : `回滚本次导入（${applySummary.succeeded} 行）`}
              </button>
            </div>
            {rollback.data && (
              <p className="adm-hint" data-testid="admin-import-rollback-result">
                {importRollbackText(rollback.data)}
              </p>
            )}
            {rollback.isError && (
              <p className={styles.dangerText} role="alert">
                回滚失败：{describeAdminError(rollback.error)}
              </p>
            )}
          </div>
        )}
      </section>

    </div>
  );
}
