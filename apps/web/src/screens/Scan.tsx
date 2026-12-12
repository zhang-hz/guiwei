/**
 * 扫码 `/scan`（真实数据版）。
 *
 * 数据流：条码先经共享 `validateBarcode` 做格式/校验位检查，再 `GET /catalog/resolve?barcode=`：
 * - `hit`：展示商品参考信息（名称/品牌/分类/规格/建议库存与位置，均为可编辑预填），确认后跳 `/add?barcode=`；
 * - `miss` / `unavailable`：保留条码并转手动填写，不阻断录入；
 * - 请求失败：可读错误 + 重试，不伪造命中。
 *
 * 布局：本页只做阶段编排与页面区域布局（`features/scan/scan-page.css`）；取景/HUD 视觉在
 * `components/surfaces/scan/ScanHud.module.css`（视觉例外域），识别中/结果/目录内容视觉分别在
 * `ScanRecognizing` / `ScanResult` / `ScanCatalog` Module。
 *
 * 边界：浏览器原生相机/条码识别能力因平台差异不在本页强依赖；页面始终提供手动输入条码作为稳定入口，
 * 深链 `?barcode=` 可直接进入解析，便于自动化断言与外部扫码 App 回跳。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { CatalogProduct, ResolveResponse } from "@guiwei/shared";
import { validateBarcode } from "@guiwei/shared/pure";

import { useSession } from "../app/providers/SessionProvider";
import { ActionBar, FormField } from "../components/layout";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Sheet } from "../components/layout/Sheet";
import { ScanControls } from "../components/surfaces/scan/ScanControls";
import { ScanTopBar } from "../components/surfaces/scan/ScanTopBar";
import { ScanViewfinder } from "../components/surfaces/scan/ScanViewfinder";
import { Button } from "../components/ui/Button";
import hudStyles from "../components/surfaces/scan/ScanHud.module.css";
import resultStyles from "../components/surfaces/scan/ScanResult.module.css";
import { Icon } from "../lib/icons";
import { useOnlineStatus } from "../data/query/use-online-status";
import { QK } from "../data/query/query-keys";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { can } from "../features/session/model";
import { catalogResolveView, describeCatalogError } from "../features/catalog/model";
import {
  catalogEntryLabel,
  catalogEntryMode,
  type CatalogEntryMode,
} from "../features/catalog/catalog-form";
import { useBarcodeResolveQuery } from "../features/catalog/queries";
import { ScanPrivacyNotice } from "../features/catalog/ScanPrivacyNote";
import { FamilyCatalogSheet } from "../features/catalog/components/FamilyCatalogSheet";
import { useCameraScanner } from "../features/catalog/scan-camera";
import { decodeBarcodeFromImageFile } from "../features/catalog/barcode-decoder";
import { BarcodeBlock, ResolvingOverlay } from "../features/catalog/scan-visuals";
import { formatLiveCameraInfo } from "../features/media/live-camera";
import "../features/scan/scan-page.css";

/** 扫码阶段：取景 → 解析 → 命中/未收录/目录不可用；手动输入是覆盖层。 */
type ScanStage = "scanning" | "resolving" | "result" | "miss" | "unavailable";

/** 解析结果里的条码制式 → 用户可读名称。 */
const BARCODE_FORMAT_LABELS = {
  ean13: "EAN-13",
  ean8: "EAN-8",
  upca: "UPC-A",
  upce: "UPC-E",
} as const;

/** 扫码页面。 */
export function ScanScreen() {
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/add");
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const { session } = useSession();
  const canWrite = can(session, "editor");
  const [params] = useSearchParams();
  const initialCode = useMemo(() => {
    const raw = (params.get("barcode") ?? params.get("code") ?? "").trim();
    return /^\d{6,14}$/u.test(raw) ? raw : "";
  }, [params]);

  const [stage, setStage] = useState<ScanStage>(initialCode ? "resolving" : "scanning");
  const [code, setCode] = useState(initialCode);
  const [resolveCode, setResolveCode] = useState<string | null>(initialCode || null);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [catalogMode, setCatalogMode] = useState<CatalogEntryMode>("add");
  const [catalogFeedback, setCatalogFeedback] = useState<string | null>(null);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [albumError, setAlbumError] = useState<string | null>(null);

  const albumInputRef = useRef<HTMLInputElement | null>(null);

  const resolve = useBarcodeResolveQuery(resolveCode);
  const view = resolve.data ? catalogResolveView(resolve.data) : null;
  const resolveError = resolve.error ? describeCatalogError(resolve.error) : null;
  const barcodeFormatLabel = resolve.data ? BARCODE_FORMAT_LABELS[resolve.data.format] : null;
  const entryMode = view?.status === "hit" ? catalogEntryMode(view.product) : "add";
  const modelHref =
    view?.status === "hit"
      ? `/import?name=${encodeURIComponent(view.product.name)}${
          view.product.category === null ? "" : `&category=${encodeURIComponent(view.product.category)}`
        }&barcode=${encodeURIComponent(code)}`
      : null;

  // 深链条码重新进入扫码页时让同码缓存失效：持久化缓存可能来自上一次解析，
  // 不应让它覆盖本次目录状态（同一条码在目录恢复/未收录之间切换时尤其明显）。
  useEffect(() => {
    if (!initialCode) return;
    void queryClient.invalidateQueries({
      queryKey: QK.catalog.resolve(initialCode),
      exact: true,
    });
  }, [initialCode, queryClient]);

  useEffect(() => {
    // 目录状态可能因持久化缓存或重试而二次变化：只要当前不在取景态，就跟着最新响应走，
    // 避免「缓存先给 miss、刷新后变 unavailable」时阶段停留在旧值。
    if (!resolve.data || stage === "scanning") return;
    const next = catalogResolveView(resolve.data);
    setStage(next.status === "hit" ? "result" : next.status === "miss" ? "miss" : "unavailable");
  }, [resolve.data, stage]);

  useEffect(() => {
    if (resolve.isError && stage === "resolving") setStage("result");
  }, [resolve.isError, stage]);

  const startResolve = useCallback(
    (raw: string) => {
      if (!online) {
        setManualCode(raw);
        setManualOpen(true);
        setManualError("当前离线，无法查询商品目录；可以继续手动填写物品。");
        return;
      }
      const validation = validateBarcode(raw);
      if (!validation.ok) {
        setManualError(validation.message);
        return;
      }
      setManualError(null);
      setCatalogFeedback(null);
      setCode(validation.normalized);
      setResolveCode(validation.normalized);
      setStage("resolving");
      setManualOpen(false);
    },
    [online],
  );

  const {
    camera,
    videoRef,
    info: cameraInfo,
    decoderStatus,
    notice: scannerNotice,
    torch,
    retry: retryCamera,
    toggleTorch,
  } = useCameraScanner(stage === "scanning" && !manualOpen, startResolve);

  /**
   * 相册条码：只在本机解码照片里的条码，不上传、不进入 AI 识别。
   * 识别不到时明确提示换图或手动输入，不伪造条码。
   */
  const onAlbumInput = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAlbumError(null);
    setAlbumBusy(true);
    try {
      const raw = await decodeBarcodeFromImageFile(file);
      if (!raw) {
        setAlbumError(
          decoderStatus === "unavailable"
            ? "当前浏览器无法解码条码，请手动输入。"
            : "这张照片里没有识别到条码。换一张更清晰、条码完整的照片，或手动输入。",
        );
        return;
      }
      const validation = validateBarcode(raw);
      if (!validation.ok) {
        setAlbumError(
          `识别到「${raw.length > 24 ? `${raw.slice(0, 24)}…` : raw}」，但它不是可查询的商品条码。`,
        );
        return;
      }
      startResolve(validation.normalized);
    } catch {
      setAlbumError("照片没有识别成功，请重试或手动输入条码。");
    } finally {
      setAlbumBusy(false);
    }
  };

  const restart = useCallback(() => {
    setStage("scanning");
    setCode("");
    setResolveCode(null);
    setManualOpen(false);
    setManualError(null);
    setCatalogFeedback(null);
    setAlbumError(null);
  }, []);

  const retryResolve = () => {
    if (!resolveCode) return;
    setStage("resolving");
    void resolve.refetch();
  };

  /** 保存后进入创建页；命中/未收录都保留条码，由创建页决定预填或手动。 */
  const continueWithBarcode = () => {
    navigate(`/add?barcode=${encodeURIComponent(code)}`);
  };

  /** 顶部栏的「手动输入」从空条码开始，避免沿用上一次结果。 */
  const openManualFromTop = () => {
    setManualCode("");
    setManualError(null);
    setManualOpen(true);
  };

  /**
   * 商品目录保存成功：把服务端返回的商品写回条码解析缓存并切到命中态，
   * 未收录 → 命中、系统条目 → 家庭目录编辑都以服务端结果为准。
   */
  const onCatalogSaved = (product: CatalogProduct) => {
    const current = resolve.data;
    const next: ResolveResponse = {
      barcode: code,
      format: current?.format ?? "ean13",
      status: "hit",
      product,
      fallback: null,
      message: null,
    };
    queryClient.setQueryData(QK.catalog.resolve(code), next);
    setStage("result");
    setCatalogOpen(false);
    setCatalogFeedback(
      catalogMode === "edit"
        ? `已保存商品「${product.name}」`
        : `已加入我的商品目录「${product.name}」`,
    );
  };

  /** 打开目录表单：加入/编辑由当前结果决定，保存反馈沿用打开时的动作。 */
  const openCatalog = (mode: CatalogEntryMode) => {
    setCatalogMode(mode);
    setCatalogOpen(true);
  };

  // 取景框状态条/说明文案由页面按阶段与相机状态归纳，视觉组件只渲染。
  const viewfinderStatus =
    stage === "resolving"
      ? "正在查询商品目录"
      : camera.status === "active"
        ? decoderStatus === "unavailable"
          ? "相机已开启 · 无法自动识别"
          : decoderStatus === "loading"
            ? "相机取景中 · 准备识别"
            : "相机取景中 · 自动识别"
        : camera.status === "starting"
          ? "正在打开相机"
          : "相机不可用";
  const viewfinderCaption =
    camera.status === "active"
      ? cameraInfo
        ? `${formatLiveCameraInfo(cameraInfo)} · 对准条码`
        : "对准条码，保持稳定"
      : "可用相册条码、手动输入，或直接填写物品";

  return (
    <ScreenScaffold
      kind="immersive"
      measure="none"
      className="scan-page"
      testId="scan-scaffold"
    >
      <div
        className={`scan-screen ${hudStyles.screen}`}
        data-testid="scan-screen"
        data-stage={stage}
        data-hit={stage === "resolving" && code ? "1" : "0"}
        data-torch={torch.on ? "1" : "0"}
      >
        <div className={hudStyles.stage}>
          <div className={hudStyles.ambient} aria-hidden="true" />

          <ScanTopBar
            onClose={() => goBack()}
            torchSupported={torch.supported}
            torchOn={torch.on}
            torchBusy={torch.busy}
            onToggleTorch={() => void toggleTorch()}
            onManualEntry={openManualFromTop}
          />

          <div className="scan-main">
            {!online && (
              <p className={`scan-hint ${hudStyles.hint}`} role="status" data-testid="scan-offline">
                <Icon name="globe" size={15} strokeWidth={2} />
                <span>当前离线：条码解析需要联网；仍可直接手动填写物品。</span>
              </p>
            )}
            <ScanViewfinder
              videoRef={videoRef}
              cameraStatus={camera.status}
              cameraMessage={camera.message}
              decoderStatus={decoderStatus}
              statusText={viewfinderStatus}
              captionText={viewfinderCaption}
              resolving={stage === "resolving"}
              onRetryCamera={() => void retryCamera()}
            />

            {scannerNotice && (
              <p
                className={`scan-hint ${hudStyles.hint} ${hudStyles.hintNotice}`}
                role="status"
                data-testid="scan-notice"
              >
                <Icon name="shield" size={15} strokeWidth={2} />
                <span>{scannerNotice}</span>
              </p>
            )}
            {albumBusy && (
              <p className={`scan-hint ${hudStyles.hint}`} role="status" data-testid="scan-album-busy">
                <Icon name="image" size={15} strokeWidth={2} />
                <span>正在识别相册照片里的条码…</span>
              </p>
            )}
            {albumError && (
              <p
                className={`scan-hint ${hudStyles.hint} ${hudStyles.hintError}`}
                role="alert"
                data-testid="scan-album-error"
              >
                <Icon name="shield" size={15} strokeWidth={2} />
                <span>{albumError}</span>
              </p>
            )}

            <p className={`scan-hint ${hudStyles.hint}`}>
              <Icon name="scan" size={15} strokeWidth={2} />
              <span>
                {camera.status === "active"
                  ? decoderStatus === "unavailable"
                    ? "相机已开启，但此浏览器不能自动识别条码：请手动输入条码或直接填写物品。"
                    : "条码放框内自动识别；识别成功会振动/提示并显示条码与商品卡"
                  : "没有相机也可以完成：识别相册里的条码、手动输入条码，或直接填写物品"}
              </span>
            </p>

            <ScanPrivacyNotice />
          </div>

          {stage === "scanning" && (
            <ScanControls
              albumBusy={albumBusy}
              onOpenAlbum={() => albumInputRef.current?.click()}
              onManualEntry={() => setManualOpen(true)}
            />
          )}

          {stage === "resolving" && <ResolvingOverlay barcode={code} />}

          <Sheet
            open={stage === "result" && Boolean(resolveError) && !manualOpen}
            onClose={restart}
            title="商品目录暂时不可用"
            footer={
              <ActionBar
                primary={{
                  label: "重试查询",
                  onClick: retryResolve,
                  testId: "scan-retry",
                }}
                secondary={{
                  label: "手动填写",
                  onClick: continueWithBarcode,
                  testId: "scan-manual-continue",
                }}
              />
            }
          >
            <div data-testid="scan-error">
              <div className={resultStyles.emptyMark}>
                <Icon name="shield" size={22} strokeWidth={2} />
              </div>
              <p className={resultStyles.emptyCaption}>{resolveError}</p>
              <BarcodeBlock barcode={code} label={barcodeFormatLabel ?? "商品条码"} />
            </div>
          </Sheet>

          <Sheet
            open={stage === "result" && view?.status === "hit" && !manualOpen}
            onClose={restart}
            title="条码商品识别结果"
            subtitle={view?.status === "hit" ? view.product.name : undefined}
            footer={
              <ActionBar
                primary={{
                  label: "确认并填写",
                  onClick: continueWithBarcode,
                  icon: "check",
                  testId: "scan-result-confirm",
                }}
                secondary={{
                  label: "重新扫描",
                  onClick: restart,
                  testId: "scan-result-rescan",
                }}
              />
            }
          >
            {view?.status === "hit" && (
              <div data-testid="scan-result">
                <div className={resultStyles.resultHead}>
                  <span className={resultStyles.badge}>
                    <Icon name="check" size={12} strokeWidth={2.6} />
                    条码已匹配
                  </span>
                  <span className={resultStyles.match}>
                    商品目录 · {barcodeFormatLabel ?? "条码"}
                  </span>
                </div>

                <div className={resultStyles.product}>
                  <div className={resultStyles.info}>
                    <span className={resultStyles.brand}>{view.product.brand ?? "未标注品牌"}</span>
                    <h2 className={resultStyles.name} data-testid="scan-result-name">
                      {view.product.name}
                    </h2>
                    <div className={resultStyles.chips}>
                      <span className={resultStyles.chip}>{view.product.category ?? "未分类"}</span>
                      {view.product.tags.slice(0, 2).map((tag) => (
                        <span key={tag} className={`${resultStyles.chip} ${resultStyles.chipSoft}`}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <BarcodeBlock barcode={code} label={barcodeFormatLabel ?? "商品条码"} />

                <dl className={resultStyles.specs}>
                  {view.product.specs.map((entry) => (
                    <div className={resultStyles.spec} key={entry.label}>
                      <dt>{entry.label}</dt>
                      <dd>{entry.value}</dd>
                    </div>
                  ))}
                </dl>

                <div className={resultStyles.facts}>
                  <div className={resultStyles.fact}>
                    <span>建议库存</span>
                    <strong>{view.product.suggestedStock ?? "—"}</strong>
                  </div>
                  <div className={resultStyles.fact}>
                    <span>建议位置</span>
                    <strong>{view.product.suggestedPlace ?? "保存时自行选择"}</strong>
                  </div>
                </div>

                <p className={resultStyles.note}>
                  规格与库存来自商品目录参考值，下一步可调整；照片与位置在创建页确认。
                </p>

                <div className={resultStyles.catalogEntry} data-testid="scan-catalog-actions">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={!canWrite}
                    onClick={() => openCatalog(entryMode)}
                    testId={
                      entryMode === "edit" ? "scan-result-catalog-edit" : "scan-result-catalog-add"
                    }
                  >
                    <Icon
                      name={entryMode === "edit" ? "pencil" : "plus"}
                      size={15}
                      strokeWidth={2.2}
                    />
                    {catalogEntryLabel(entryMode)}
                  </Button>
                  {/*
                    e2e 契约（`find-scan-pages`）从本按钮读取 `data-href`；共享 Button 当前没有
                    data-* 透传口，故这里保留直接 .btn 调用点。
                  */}
                  {modelHref && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      disabled={!canWrite}
                      data-href={modelHref}
                      onClick={() => navigate(modelHref)}
                      data-testid="scan-result-model"
                    >
                      <Icon name="cube" size={15} strokeWidth={2} />
                      生成同款模型
                    </button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setManualOpen(true)} testId="scan-result-manual">
                    <Icon name="pencil" size={15} strokeWidth={2} />
                    换个条码
                  </Button>
                </div>
                {!canWrite && (
                  <p className="inline-hint" data-testid="scan-write-reason" role="status">
                    你是只读成员：可以查看商品信息，但不能加入商品目录或生成模型。
                  </p>
                )}
                {catalogFeedback && (
                  <p className="inline-hint text-success" data-testid="scan-catalog-feedback" role="status">
                    <Icon name="check" size={13} strokeWidth={2.4} />
                    {catalogFeedback}
                  </p>
                )}
              </div>
            )}
          </Sheet>

          <Sheet
            open={(stage === "miss" || stage === "unavailable") && Boolean(view) && !manualOpen}
            onClose={restart}
            title={stage === "unavailable" ? "商品目录暂不可用" : "商品库暂未收录"}
            footer={
              <ActionBar
                primary={{
                  label: "手动填写",
                  onClick: continueWithBarcode,
                  icon: "pencil",
                  testId: "scan-miss-continue",
                }}
                secondary={{
                  label: "重新扫描",
                  onClick: restart,
                  testId: "scan-miss-restart",
                }}
              />
            }
          >
            {(stage === "miss" || stage === "unavailable") && view && (
              <div
                data-testid={stage === "miss" ? "scan-miss" : "scan-unavailable"}
              >
                <div className={resultStyles.emptyMark}>
                  <Icon name={stage === "unavailable" ? "shield" : "search"} size={22} strokeWidth={2} />
                </div>
                <p className={resultStyles.emptyCaption}>{view.message}</p>
                <BarcodeBlock barcode={code} label={barcodeFormatLabel ?? "商品条码"} />
                <p className={resultStyles.note} data-testid="scan-catalog-message">
                  {stage === "miss"
                    ? "保存后条码会与物品一起记录，方便之后收录同款。"
                    : "可以先手动填写名称与分类，稍后再补录商品目录。"}
                </p>
                <div className={resultStyles.catalogEntry}>
                  {stage === "miss" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!canWrite}
                      onClick={() => openCatalog("add")}
                      testId="scan-miss-catalog-add"
                    >
                      <Icon name="plus" size={15} strokeWidth={2.2} />
                      加入家庭商品目录
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setManualOpen(true)} testId="scan-miss-manual">
                    <Icon name="scan" size={15} strokeWidth={2} />
                    换个条码
                  </Button>
                  {stage === "miss" && !canWrite && (
                    <p className="inline-hint" data-testid="scan-write-reason" role="status">
                      你是只读成员：不能加入家庭商品目录。
                    </p>
                  )}
                </div>
              </div>
            )}
          </Sheet>

          <Sheet
            open={manualOpen}
            onClose={() => setManualOpen(false)}
            title="手动输入条码"
            subtitle="包装背面 13 位数字，最后一位是校验位"
            footer={
              <ActionBar
                primary={{
                  label: "查询商品",
                  onClick: () => startResolve(manualCode),
                  disabled: manualCode.length < 8 || !online,
                  icon: "search",
                  testId: "scan-manual-submit",
                }}
                secondary={{
                  label: "直接手动填写物品",
                  onClick: () => navigate("/add?stage=form"),
                  testId: "scan-manual-add",
                }}
              />
            }
          >
            <div data-testid="scan-manual-sheet">
              <form
                className={resultStyles.modalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  startResolve(manualCode);
                }}
              >
                <FormField
                  label="条码数字"
                  htmlFor="scan-manual-code"
                  error={manualError}
                  hint={
                    online
                      ? `${manualCode.length}/14 · 输入完整条码后会自动校验校验位。`
                      : "当前离线：查询商品目录需要联网；可直接手动填写物品。"
                  }
                >
                  <input
                    id="scan-manual-code"
                    className="form-input tap-input"
                    value={manualCode}
                    onChange={(event) => {
                      setManualCode(event.target.value.replace(/\D/gu, "").slice(0, 14));
                      setManualError(null);
                    }}
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus
                    maxLength={14}
                    placeholder="6901028089296"
                    data-testid="scan-manual-input"
                  />
                </FormField>
              </form>
            </div>
          </Sheet>

          <input
            ref={albumInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              void onAlbumInput(event);
            }}
            data-testid="scan-album-input"
          />

          <FamilyCatalogSheet
            open={catalogOpen}
            product={view?.status === "hit" ? view.product : null}
            barcode={code}
            canWrite={canWrite}
            online={online}
            onClose={() => setCatalogOpen(false)}
            onSaved={onCatalogSaved}
          />
        </div>
      </div>
    </ScreenScaffold>
  );
}
