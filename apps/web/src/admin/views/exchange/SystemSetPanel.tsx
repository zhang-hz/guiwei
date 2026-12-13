/**
 * 管理台「导入导出 · 系统集」面板：系统集发行物 ZIP 单包导出 + 整包导入 stepper。
 *
 * 职责：环境级发行物操作的桌面编排：
 * - 导出：existing export API 取 manifest → 逐个读取内容寻址资产 → 共享 `packReleasePackage`
 *   生成与 CLI 同格式的 ZIP（release.json + assets/<sha256>.bin + SHA256SUMS）→ 浏览器下载；
 * - 导入：选择同一格式 ZIP → 共享 `readReleasePackage` 在浏览器校验清单/资产/摘要/SHA256SUMS →
 *   0 写预演（existing preview API）→ 最终危险确认 → 逐个 `stageAsset` 全部成功后再 existing
 *   apply（planDigest）；任一步失败都不应用；
 * - 预演返回新增/更新/移除/冲突清单；冲突非空时整包不可应用。
 *
 * 边界：不伪造发行历史、导入记录或回退入口；预演不写任何数据；计划只保存在会话内，
 * 重新选择压缩包后旧计划立即失效。ZIP 编解码与包校验只复用共享契约，不在页面复制格式。
 * 资产读取使用同源内容寻址端点（`/api/v1/model-assets/<64hex>`，Cookie 会话）。
 *
 * 依赖方向：`features/model-library` 的 queries/mutations/纯视图函数、`@guiwei/shared` 的
 * ZIP 编解码与契约、管理台壳层原语；本文件位于管理台层（仅 `/admin/exchange?tab=system`
 * 消费），不进入共享组件库。
 *
 * 关键不变量：
 * - 导出 ZIP 的资产集合与 manifest.assets 一一对应，任一资产读取失败整体失败、不生成半包；
 * - apply 必须携带预演返回的 planDigest；计划过期由服务端拒绝并提示重新预演；
 * - 资产暂存必须在 apply 之前全部完成，暂存失败绝不调用 apply；
 * - 冲突非空时 apply 禁用且整包失败，不产生部分发行物；
 * - 应用是破坏性全量替换，只在最终 ConfirmDialog 中确认（弹窗不承载流程）；
 * - 非管理员不渲染环境级操作入口。
 */
import { useRef, useState } from "react";
import {
  MAX_RELEASE_PACKAGE_BYTES,
  packReleasePackage,
  readReleasePackage,
  type ModelReleasePlanView,
  type ReleasePackage,
} from "@guiwei/shared";
import { API_BASE_PATH } from "@guiwei/shared/http";

import { Banner } from "../../../components/layout";
import { ConfirmDialog } from "../../../components/layout/ConfirmDialog";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import { useSession } from "../../../app/providers/SessionProvider";
import { useToast } from "../../../app/providers/ToastProvider";
import { isAppError } from "../../../data";
import { sessionRole } from "../../../features/session/model";
import {
  describeModelLibraryError,
  modelLibraryCapabilities,
} from "../../../features/model-library/view-model";
import { MetricFact } from "../../../features/model-library/components/model-facts";
import {
  useApplyReleaseImportMutation,
  useExportReleaseMutation,
  usePreviewReleaseImportMutation,
  useStageAssetMutation,
} from "../../../features/model-library/mutations";
import { useLibraryStateQuery } from "../../../features/model-library/queries";
import styles from "../../../components/screens/AdminExchange.module.css";
import { formatBytes } from "./model";

/** 导入 stepper 步骤编号。 */
type ImportStep = 1 | 2 | 3 | 4;

/** 四步导入流程；与 `admin/views/exchange/ImportTab.tsx` 使用同一套步骤条视觉。 */
const IMPORT_STEPS: readonly { step: ImportStep; label: string }[] = [
  { step: 1, label: "选择压缩包" },
  { step: 2, label: "校验预演" },
  { step: 3, label: "确认" },
  { step: 4, label: "结果" },
];

/** 摘要短标签（8 位十六进制，仅展示，不当作可读身份）。 */
function shortDigest(digest: string): string {
  return digest.replace(/^sha256:/u, "").slice(0, 8);
}

/** 应用/预演错误文案：AppError 走稳定映射，其余错误保留可读消息。 */
function describeFailure(failure: unknown, fallback: string): string {
  if (isAppError(failure)) return describeModelLibraryError(failure);
  if (failure instanceof Error && failure.message.length > 0) return failure.message;
  return fallback;
}

/**
 * 读取导出环境的单个资产字节。
 *
 * @param digest `sha256:` + 64 位十六进制摘要。
 * @returns 资产原始字节。
 * @throws 资产不可读或响应非 2xx 时抛出带摘要提示的错误；由导出流程整体失败。
 */
async function fetchAssetBytes(digest: string): Promise<Uint8Array> {
  const hex = digest.replace(/^sha256:/u, "");
  let response: Response;
  try {
    response = await fetch(`${API_BASE_PATH}/model-assets/${hex}`, {
      method: "GET",
      credentials: "same-origin",
    });
  } catch {
    throw new Error(`读取资产 ${shortDigest(digest)} 失败：网络不可用或请求被中断。`);
  }
  if (!response.ok) {
    throw new Error(`读取资产 ${shortDigest(digest)} 失败：HTTP ${String(response.status)}。`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** 触发浏览器下载 ZIP（仅成功导出后调用；无 Blob URL 环境下静默跳过）。 */
function downloadZip(bytes: Uint8Array, filename: string): void {
  if (typeof URL.createObjectURL !== "function") return;
  const blob = new Blob([bytes as unknown as BlobPart], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

/** 系统集范围面板：ZIP 导出 + ZIP 导入 stepper。 */
export default function SystemSetPanel() {
  const { session } = useSession();
  const capabilities = modelLibraryCapabilities(sessionRole(session));

  if (!capabilities.admin) {
    return (
      <div className="adm-exchange__tab" data-testid="admin-system-set">
        <Banner
          role="alert"
          icon="shield"
          title="需要管理员权限"
          caption="系统集发行物的导出与导入属于环境级操作，仅管理员可以执行。"
        />
      </div>
    );
  }

  return (
    <div className="adm-exchange__tab" data-testid="admin-system-set">
      <SystemSetExport />
      <SystemSetImport />
    </div>
  );
}

/** 导出当前系统集为 ZIP 发行包。 */
function SystemSetExport() {
  const { show: showToast } = useToast();
  const state = useLibraryStateQuery(true);
  const exportRelease = useExportReleaseMutation();
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{
    manifestDigest: string;
    modelCount: number;
    assetCount: number;
    zipBytes: number;
    filename: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** 导出当前系统集：export API → 逐资产读取 → 打包 ZIP → 下载；任一步失败整体失败。 */
  const handleExport = async () => {
    if (exporting) return;
    setError(null);
    setResult(null);
    setProgress(null);
    setExporting(true);
    try {
      const response = await exportRelease.mutateAsync();
      const total = response.manifest.assets.length;
      const assets = new Map<string, Uint8Array>();
      for (let index = 0; index < response.manifest.assets.length; index += 1) {
        const asset = response.manifest.assets[index];
        if (asset === undefined) continue;
        setProgress({ done: index, total });
        assets.set(asset.digest, await fetchAssetBytes(asset.digest));
      }
      setProgress({ done: total, total });
      const zip = await packReleasePackage(response.manifest, assets);
      const filename = `system-library-${shortDigest(response.manifestDigest)}.zip`;
      downloadZip(zip, filename);
      setResult({
        manifestDigest: response.manifestDigest,
        modelCount: response.manifest.models.length,
        assetCount: total,
        zipBytes: zip.byteLength,
        filename,
      });
      showToast(
        `已导出系统集 ZIP：${String(response.manifest.models.length)} 个模型 · ${String(total)} 个资产`,
      );
    } catch (failure) {
      setError(`${describeFailure(failure, "导出失败，请重试。")}（未生成 ZIP 文件）`);
    } finally {
      setExporting(false);
      setProgress(null);
    }
  };

  return (
    <section
      className="card adm-exchange__panel"
      aria-label="系统集发行物导出"
      data-testid="admin-system-set-export"
    >
      <header className="adm-exchange__panel-head">
        <div>
          <h3 className={styles.panelTitle}>系统集发行物（ZIP）</h3>
          <p className={styles.hint}>
            导出当前环境全部系统模型的已发布当前集，与 CLI 同口径打包为 ZIP 单包（清单 + 资产 +
            校验和），供另一环境整包导入。发行物只包含已发布内容，不包含家庭模型与家庭绑定。
          </p>
        </div>
        <div className="adm-exchange__actions">
          <Button
            variant="primary"
            size="sm"
            loading={exporting}
            onClick={() => void handleExport()}
            testId="admin-system-set-export-run"
          >
            <Icon name="download" size={14} strokeWidth={2} />
            导出 ZIP
          </Button>
        </div>
      </header>

      {state.data ? (
        <div className="adm-chips" data-testid="admin-system-set-state">
          <MetricFact label="当前 RuntimeProfile" value={state.data.activeRuntimeProfile} />
          <MetricFact label="目录版本" value={state.data.catalogVersion} />
          <MetricFact label="系统模型" value={state.data.modelCounts.system} />
          <MetricFact label="家庭模型" value={state.data.modelCounts.family} />
          <MetricFact
            label="最近发行摘要"
            value={
              state.data.currentReleaseDigest === null
                ? "无"
                : `发行 ${shortDigest(state.data.currentReleaseDigest)}`
            }
          />
        </div>
      ) : state.isError ? (
        <Banner role="alert" icon="shield" title="环境状态读取失败" caption="可以重试或稍后再看。" />
      ) : (
        <p className={styles.hint} aria-busy="true">
          正在读取环境状态…
        </p>
      )}

      {progress && (
        <p className="adm-hint" aria-busy="true" data-testid="admin-system-set-export-progress">
          正在读取资产并打包 {Math.min(progress.done + 1, progress.total)}/{progress.total}…
        </p>
      )}

      {error && (
        <p className="adm-inline-error" role="alert" data-testid="admin-system-set-export-error">
          {error}
        </p>
      )}

      {result && (
        <div
          className={`adm-exchange__result ${styles.result}`}
          data-testid="admin-system-set-export-result"
        >
          <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
            <span>模型 {result.modelCount} 个</span>
            <span>资产 {result.assetCount} 个</span>
            <span>ZIP {formatBytes(result.zipBytes)}</span>
            <span className={styles.mono}>发行 {shortDigest(result.manifestDigest)}</span>
            <span className="badge badge--green">已下载</span>
          </div>
          <p className={styles.hint}>
            已下载 {result.filename}；在「导入」页签选择该 ZIP 即可整包替换目标环境系统集。
          </p>
        </div>
      )}
    </section>
  );
}

/** 导入 ZIP 发行包：选择压缩包 → 校验预演 → 确认 → 结果。 */
function SystemSetImport() {
  const { show: showToast } = useToast();
  const previewImport = usePreviewReleaseImportMutation();
  const applyImport = useApplyReleaseImportMutation();
  const stageAsset = useStageAssetMutation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  /** 浏览器内校验通过的发行包（清单 + 按摘要索引的资产字节）。 */
  const [loaded, setLoaded] = useState<
    (ReleasePackage & { fileName: string; sizeBytes: number }) | null
  >(null);
  const [selected, setSelected] = useState<{ name: string; size: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [plan, setPlan] = useState<ModelReleasePlanView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<{ applied: boolean; manifestDigest: string } | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);
  /** 最终确认后的执行进度：先逐个暂存资产，全部成功后才应用。 */
  const [running, setRunning] = useState<{
    phase: "staging" | "applying";
    done: number;
    total: number;
    digest: string | null;
  } | null>(null);

  const step: ImportStep = applied !== null ? 4 : plan !== null ? 3 : loaded !== null ? 2 : 1;
  const conflicts = plan?.conflicts ?? [];
  const canApply = plan !== null && plan.action === "apply" && conflicts.length === 0;
  const assetCount = loaded?.manifest.assets.length ?? 0;

  /** 选择并校验 ZIP：只读浏览器内解析，不写任何数据；校验失败不进入预演。 */
  const handlePackageFile = async (file: File | null) => {
    if (file === null) return;
    setLoaded(null);
    setPlan(null);
    setApplied(null);
    setError(null);
    setSelected({ name: file.name, size: file.size });
    if (!/\.zip$/iu.test(file.name)) {
      setError("请选择系统集导出得到的 .zip 发行物包。");
      return;
    }
    if (file.size === 0) {
      setError("发行物包为空，请重新导出。");
      return;
    }
    if (file.size > MAX_RELEASE_PACKAGE_BYTES) {
      setError("发行物包超过 2 GiB 上限，请分环境导出。");
      return;
    }
    setReading(true);
    try {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch {
        setError("读取发行物包失败，请重新选择文件。");
        return;
      }
      try {
        const parsed = await readReleasePackage(bytes);
        setLoaded({ ...parsed, fileName: file.name, sizeBytes: file.size });
      } catch (failure) {
        setError(
          `发行物包校验失败：${failure instanceof Error ? failure.message : "包内容不合法。"}`,
        );
      }
    } finally {
      setReading(false);
    }
  };

  /** 0 写预演：服务端返回新增/更新/移除/冲突与计划摘要。 */
  const handlePreview = async () => {
    if (loaded === null) return;
    setError(null);
    setPlan(null);
    setApplied(null);
    try {
      setPlan(await previewImport.mutateAsync({ manifest: loaded.manifest }));
    } catch (failure) {
      setError(describeModelLibraryError(failure));
    }
  };

  /** 最终确认：先逐个暂存资产（内容寻址、幂等），全部成功后按计划摘要应用。 */
  const handleApply = async () => {
    if (loaded === null || plan === null) return;
    setError(null);
    let phase: "staging" | "applying" = "staging";
    let stagingDigest: string | null = null;
    try {
      const assets = loaded.manifest.assets;
      for (let index = 0; index < assets.length; index += 1) {
        const asset = assets[index];
        if (asset === undefined) continue;
        const bytes = loaded.assets.get(asset.digest);
        if (bytes === undefined) {
          throw new Error(`发行物资产缺失：${asset.digest.slice(0, 15)}…`);
        }
        stagingDigest = asset.digest;
        setRunning({ phase: "staging", done: index, total: assets.length, digest: asset.digest });
        await stageAsset.mutateAsync({
          sha256Hex: asset.digest.slice("sha256:".length),
          bytes: new Blob([bytes as unknown as BlobPart], { type: asset.mime }),
          mime: asset.mime,
        });
      }
      phase = "applying";
      setRunning({ phase: "applying", done: assets.length, total: assets.length, digest: null });
      const appliedResponse = await applyImport.mutateAsync({
        manifest: loaded.manifest,
        planDigest: plan.planDigest,
      });
      setConfirmApply(false);
      setApplied(appliedResponse);
      setPlan(null);
      showToast(
        appliedResponse.applied ? "系统集已应用：目标环境已整包替换" : "目标状态与发行物一致（no-op）",
      );
    } catch (failure) {
      setConfirmApply(false);
      if (phase === "staging") {
        // 资产暂存失败不得应用；暂存按内容寻址幂等，保留预演计划允许重试。
        const digestLabel =
          stagingDigest === null ? "" : `（资产 ${shortDigest(stagingDigest)}）`;
        setError(`资产暂存失败${digestLabel}，未应用发行物：${describeModelLibraryError(failure)}`);
      } else {
        // 应用失败（含计划过期）：计划凭证可能已过期，必须重新预演。
        setPlan(null);
        setError(describeModelLibraryError(failure));
      }
    } finally {
      setRunning(null);
    }
  };

  /** 重新开始一次导入：清空选中文件与派生状态。 */
  const resetImport = () => {
    setLoaded(null);
    setSelected(null);
    setPlan(null);
    setApplied(null);
    setError(null);
    if (fileInputRef.current !== null) fileInputRef.current.value = "";
  };

  const stagingPercent =
    running === null
      ? 0
      : running.phase === "applying" || running.total === 0
        ? 100
        : Math.round((running.done / running.total) * 100);

  return (
    <div className="adm-exchange__tab" aria-label="系统集发行物导入" data-testid="admin-system-set-import">
      <Banner
        role="note"
        icon="shield"
        title="系统集 ZIP 整包导入"
        caption="导入是破坏性整包替换：先在浏览器校验 ZIP，再做 0 写预演；确认后先逐个暂存资产，全部成功后才应用。"
      />

      <ol className="adm-exchange__steps" aria-label="系统集导入步骤" data-testid="admin-system-set-steps">
        {IMPORT_STEPS.map((entry) => (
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

      {error && (
        <p className="adm-inline-error" role="alert" data-testid="admin-system-set-error">
          {error}
        </p>
      )}

      <section className="card adm-exchange__panel" data-testid="admin-system-set-step-1">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>1. 选择发行物压缩包</h3>
            <p className={styles.hint}>
              只接受系统集导出得到的 .zip 发行物包；浏览器先在本地校验清单、资产与 SHA256SUMS，
              不写任何数据。
            </p>
          </div>
        </header>
        <div className="adm-row-actions adm-row-actions--wrap">
          <Button
            variant="secondary"
            size="sm"
            loading={reading}
            loadingLabel="正在校验…"
            onClick={() => fileInputRef.current?.click()}
            testId="admin-system-set-package-open"
          >
            <Icon name="upload" size={14} strokeWidth={2} />
            选择 ZIP 发行物包
          </Button>
          {(loaded !== null || selected !== null || applied !== null) && (
            <Button variant="ghost" size="sm" onClick={resetImport} testId="admin-system-set-reset">
              重新选择
            </Button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(event) => void handlePackageFile(event.target.files?.[0] ?? null)}
            data-testid="admin-system-set-package-file"
          />
        </div>

        {selected !== null && loaded === null && (
          <p className="adm-hint" data-testid="admin-system-set-selected">
            {reading ? "正在校验" : "已选择"} {selected.name}（{formatBytes(selected.size)}）
          </p>
        )}

        {loaded !== null && (
          <div
            className={`adm-exchange__result ${styles.result}`}
            data-testid="admin-system-set-package"
          >
            <div className={`adm-exchange__task-meta-row ${styles.taskMetaRow}`}>
              <span>模型 {loaded.manifest.models.length} 个</span>
              <span>资产 {loaded.manifest.assets.length} 个</span>
              <span>ZIP {formatBytes(loaded.sizeBytes)}</span>
              <span className={styles.mono}>发行 {shortDigest(loaded.manifest.manifestDigest)}</span>
              <span className="badge badge--green">包校验通过</span>
            </div>
            <p className={styles.hint}>
              RuntimeProfile {loaded.manifest.runtimeProfile} · {loaded.fileName}
            </p>
          </div>
        )}
      </section>

      <section className="card adm-exchange__panel" data-testid="admin-system-set-step-2">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>2. 校验预演</h3>
            <p className={styles.hint}>
              服务端做 0 写预演：返回新增、更新、移除与冲突清单，不写入任何数据。
            </p>
          </div>
        </header>
        <div className="adm-row-actions">
          <Button
            variant="secondary"
            size="sm"
            loading={previewImport.isPending}
            disabled={loaded === null}
            onClick={() => void handlePreview()}
            testId="admin-system-set-preview"
          >
            {plan === null ? "校验预演" : "重新预演"}
          </Button>
        </div>

        {plan && (
          <div className="adm-panel" data-testid="admin-system-set-plan">
            <h3 className="adm-panel__title">预演计划</h3>
            <div className="adm-chips">
              <MetricFact
                label="动作"
                value={plan.action === "noop" ? "无需写入（no-op）" : "整包应用"}
              />
              <MetricFact label="RuntimeProfile" value={plan.runtimeProfile} />
              <MetricFact label="新增" value={plan.create.length} />
              <MetricFact label="更新" value={plan.update.length} />
              <MetricFact label="移除" value={plan.remove.length} />
              <MetricFact label="冲突" value={conflicts.length} />
            </div>
            {plan.remove.length > 0 && (
              <div className="adm-inline-notice">
                将硬删除目标独有系统模型：
                <ul className="adm-exchange__issues">
                  {plan.remove.map((entry) => (
                    <li key={entry.id}>
                      {entry.name}（绑定 {entry.bindings ?? 0} 件）
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {conflicts.length > 0 && (
              <div className="adm-inline-error" role="alert">
                冲突非空：整包不会应用。逐项原因：
                <ul className="adm-exchange__issues">
                  {conflicts.map((conflict, index) => (
                    <li key={`${conflict.kind}-${index}`}>
                      {conflict.kind}：{conflict.detail}
                      {conflict.modelId ? `（模型 ${conflict.modelId.slice(0, 8)}）` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card adm-exchange__panel" data-testid="admin-system-set-step-3">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>3. 确认应用</h3>
            <p className={styles.hint}>
              应用会在一个请求内全量替换目标环境系统集：发行物中的模型成为当前集，目标独有系统模型被硬删除；
              被物品绑定的模型仍存在时整包失败。
              {loaded === null
                ? "确认后先逐个暂存发行包内资产，全部成功后才应用。"
                : `确认后先逐个暂存 ${String(assetCount)} 个资产，全部成功后才应用。`}
            </p>
          </div>
        </header>
        <div className="adm-row-actions adm-row-actions--wrap">
          <Button
            variant="primary"
            size="sm"
            testId="admin-system-set-apply"
            disabled={!canApply || running !== null}
            onClick={() => setConfirmApply(true)}
          >
            应用发行物
          </Button>
          {plan === null && <span className="adm-hint">先完成预演才能应用。</span>}
          {plan?.action === "noop" && (
            <span className="adm-hint">目标状态与发行物一致，应用是 no-op。</span>
          )}
          {conflicts.length > 0 && (
            <span className="adm-hint">存在 {conflicts.length} 个冲突，修正发行包后重新预演。</span>
          )}
        </div>

        {running !== null && (
          <div className="adm-exchange__progress" data-testid="admin-system-set-staging">
            <div className="adm-exchange__progress-track" aria-hidden="true">
              <span
                className="adm-exchange__progress-fill"
                style={{ width: `${String(stagingPercent)}%` }}
              />
            </div>
            <span className={styles.hint}>
              {running.phase === "staging"
                ? `正在暂存资产 ${String(running.done + 1)}/${String(running.total)}（${running.digest === null ? "" : shortDigest(running.digest)}）…全部成功后才会应用。`
                : `资产已暂存 ${String(running.total)}/${String(running.total)}，正在应用系统集…`}
            </span>
          </div>
        )}
      </section>

      <section className="card adm-exchange__panel" data-testid="admin-system-set-step-4">
        <header className="adm-exchange__panel-head">
          <div>
            <h3 className={styles.panelTitle}>4. 结果</h3>
            <p className={styles.hint}>应用完成后在这里查看结果；失败原因显示在页面上方。</p>
          </div>
        </header>
        {applied ? (
          <>
            <Banner
              role="note"
              icon="check"
              title={applied.applied ? "系统集发行物已应用" : "目标状态与发行物一致（no-op，未写入）"}
              caption={`发行 ${shortDigest(applied.manifestDigest)}`}
            />
            <div className="adm-row-actions">
              <Button variant="ghost" size="sm" onClick={resetImport} testId="admin-system-set-reset-result">
                开始新的导入
              </Button>
            </div>
          </>
        ) : (
          <p className={styles.hint}>尚未应用；成功与 no-op 的结果会显示在这里。</p>
        )}
      </section>

      <ConfirmDialog
        open={confirmApply}
        title="应用系统集发行物？"
        description={
          <>
            这是破坏性全量替换：目标环境全部系统模型会被替换为发行物当前集，目标独有系统模型（含本地提升的
            模型与草稿）会被硬删除；被引用模型仍存在时整包失败。
            {plan && (
              <span data-testid="admin-system-set-apply-impact">
                {" "}
                本次预演：新增 {plan.create.length}、更新 {plan.update.length}、移除{" "}
                {plan.remove.length}、冲突 {conflicts.length}。
              </span>
            )}
            {running === null ? (
              <span data-testid="admin-system-set-staging-note">
                {" "}
                确认后先逐个暂存 {assetCount} 个资产，全部成功后才应用。
              </span>
            ) : (
              <span data-testid="admin-system-set-staging-note">
                {" "}
                {running.phase === "staging"
                  ? `正在暂存资产 ${String(running.done + 1)}/${String(running.total)}…`
                  : "资产已暂存，正在应用系统集…"}
              </span>
            )}
          </>
        }
        confirmLabel="暂存并应用"
        tone="danger"
        surface="dialog"
        pending={running !== null || applyImport.isPending}
        error={error}
        onCancel={() => {
          if (running !== null) return;
          setConfirmApply(false);
        }}
        onConfirm={handleApply}
        testId="admin-system-set-apply-confirm"
      />
    </div>
  );
}
