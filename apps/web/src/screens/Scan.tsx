/**
 * 扫码 `/scan`（商品条码）。
 *
 * 数据流：取景解码 / 相册 / 手动输入 / 深链 → 共享 `validateBarcode` 校验并规范化 →
 * 立即打开「条码商品」对话框；对话框打开时发起一次逻辑查询（`GET /catalog/resolve`），
 * 命中显示名称/品牌/厂家，未收录/目录不可用/查询失败只保留「手动生成物品」。
 * 确认或手动生成后关闭对话框，带 `{ barcode, product, lookup }` 路由 state 进入 `/add`；
 * 添加页不再重复商品查询。
 *
 * 边界：标签码 `/scan/code` 不在本页；本页不展示商品图片、规格、库存、位置建议、
 * 分类标签、来源或结果卡，也不提供目录编辑/模型生成入口。一次弹窗只查询一次，
 * 失败不提供再次查询；关闭或重新扫码才产生新的一次生成。
 *
 * 布局：本页只做阶段编排与页面区域布局（`features/scan/scan-page.css`）；取景/HUD 视觉在
 * `components/surfaces/scan/ScanHud.module.css`，条码商品对话框在
 * `features/catalog/components/BarcodeProductSheet`。
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import type { CatalogProduct } from "@guiwei/shared";
import { normalizeBarcode, validateBarcode } from "@guiwei/shared/pure";

import { ActionBar, FormField } from "../components/layout";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { Sheet } from "../components/layout/Sheet";
import { ScanControls } from "../components/surfaces/scan/ScanControls";
import { ScanTopBar } from "../components/surfaces/scan/ScanTopBar";
import { ScanViewfinder } from "../components/surfaces/scan/ScanViewfinder";
import hudStyles from "../components/surfaces/scan/ScanHud.module.css";
import resultStyles from "../components/surfaces/scan/ScanResult.module.css";
import { isAppError } from "../data/http/app-error";
import { QK } from "../data/query/query-keys";
import { useOnlineStatus } from "../data/query/use-online-status";
import { usePlatformBack, usePlatformNavigate } from "../platform/usePlatformNavigate";
import { catalogResolveView } from "../features/catalog/model";
import {
  BarcodeProductSheet,
  type BarcodeProductDialogState,
  type BarcodeProductMissLookup,
} from "../features/catalog/components/BarcodeProductSheet";
import { useBarcodeProductLookupQuery } from "../features/catalog/queries";
import {
  scannedBarcodeFromValidation,
  useCameraScanner,
  type ScannedBarcode,
} from "../features/catalog/scan-camera";
import { decodeBarcodeFromImageFile } from "../features/catalog/barcode-decoder";
import { ScanPrivacyNotice } from "../features/catalog/ScanPrivacyNote";
import { formatLiveCameraInfo } from "../features/media/live-camera";
import type { BarcodeLookup } from "../features/item/add-route-state";
import { Icon } from "../lib/icons";
import "../features/scan/scan-page.css";

/** 页面阶段：取景或已打开条码商品对话框。 */
type ScanStage = "scanning" | "dialog";

/** 每次打开对话框的输入；`attempt` 区分同一条码的多次生成。 */
interface BarcodeLookupTarget extends ScannedBarcode {
  /** 该次生成序号；进入查询键，保证重新扫码不复用上一次结果。 */
  attempt: number;
}

/** 深链初次进入时的条码输入解析结果。 */
interface InitialBarcodeState {
  lookup: BarcodeLookupTarget | null;
  manualCode: string;
  manualError: string | null;
  manualOpen: boolean;
}

/** 把条码解析失败转成对话框可读原因；不展示状态码、端点或错误原文。 */
function barcodeLookupFailureMessage(error: unknown): string {
  if (isAppError(error) && error.status === 429) return "查询过于频繁，请稍后再试";
  return "商品查询失败，可以手动填写";
}

/** 深链 `?barcode=` → 首屏对话框或手输兜底；非法值不伪造结果。 */
function readInitialBarcode(raw: string): InitialBarcodeState {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { lookup: null, manualCode: "", manualError: null, manualOpen: false };
  }
  const validation = validateBarcode(trimmed);
  if (!validation.ok) {
    return {
      lookup: null,
      manualCode: normalizeBarcode(trimmed).replace(/\D/gu, "").slice(0, 13),
      manualError: "条码格式不正确，请核对",
      manualOpen: true,
    };
  }
  return {
    lookup: { ...scannedBarcodeFromValidation(validation), attempt: 0 },
    manualCode: "",
    manualError: null,
    manualOpen: false,
  };
}

/** 扫码页面。 */
export function ScanScreen() {
  const navigate = usePlatformNavigate();
  const goBack = usePlatformBack("/add");
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const rawParam = (params.get("barcode") ?? "").trim();

  const [initial] = useState(() => {
    const next = readInitialBarcode(rawParam);
    // 持久化缓存可能保留同一条码的上一次生成结果；挂载查询前清掉该次键，
    // 避免旧命中在新查询返回前闪现。
    if (next.lookup) {
      queryClient.removeQueries({
        queryKey: QK.catalog.resolve(next.lookup.barcode, next.lookup.attempt),
        exact: true,
      });
    }
    return next;
  });
  const [lookup, setLookup] = useState<BarcodeLookupTarget | null>(initial.lookup);
  const [manualOpen, setManualOpen] = useState(initial.manualOpen);
  const [manualCode, setManualCode] = useState(initial.manualCode);
  const [manualError, setManualError] = useState<string | null>(initial.manualError);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [albumError, setAlbumError] = useState<string | null>(null);

  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const attemptRef = useRef(initial.lookup?.attempt ?? 0);
  const appliedParamRef = useRef(rawParam);
  const dialogWasOpenRef = useRef(Boolean(initial.lookup));

  const resolve = useBarcodeProductLookupQuery(
    lookup ? { barcode: lookup.barcode, attempt: lookup.attempt } : null,
    { enabled: online },
  );

  /** 打开对话框：一次打开的查询结果不复用；相机与手输面板立即让位。 */
  const openBarcodeDialog = useCallback(
    (scan: ScannedBarcode) => {
      const attempt = attemptRef.current + 1;
      attemptRef.current = attempt;
      queryClient.removeQueries({
        queryKey: QK.catalog.resolve(scan.barcode, attempt),
        exact: true,
      });
      setLookup({ ...scan, attempt });
      setManualOpen(false);
      setManualError(null);
      setAlbumError(null);
    },
    [queryClient],
  );

  /** 关闭对话框回到取景；再次扫码或手输是新的一次生成。 */
  const closeDialog = useCallback(() => setLookup(null), []);

  // 对话框由相机/深链/手输多种入口打开；关闭时共享 Sheet 的「归还来源焦点」可能指向
  // 已卸载的手输按钮，这里统一把焦点交还取景页的手输入口，避免焦点落回 body。
  useEffect(() => {
    if (
      dialogWasOpenRef.current &&
      lookup === null &&
      !manualOpen &&
      typeof document !== "undefined"
    ) {
      document
        .querySelector<HTMLElement>('[data-testid="scan-manual-open"]')
        ?.focus({ preventScroll: true });
    }
    dialogWasOpenRef.current = lookup !== null;
  }, [lookup, manualOpen]);

  // URL 深链在页面存续期间变化时重新打开一次对话框；首次进入已由 state 初始化，
  // 这里跳过同一参数，避免首屏发起第二次查询。
  useEffect(() => {
    if (rawParam === appliedParamRef.current) return;
    appliedParamRef.current = rawParam;
    if (rawParam.length === 0) {
      setLookup(null);
      setManualOpen(false);
      setManualError(null);
      return;
    }
    const validation = validateBarcode(rawParam);
    if (!validation.ok) {
      setLookup(null);
      setManualOpen(true);
      setManualCode(normalizeBarcode(rawParam).replace(/\D/gu, "").slice(0, 13));
      setManualError("条码格式不正确，请核对");
      return;
    }
    openBarcodeDialog(scannedBarcodeFromValidation(validation));
  }, [openBarcodeDialog, rawParam]);

  /** 手动输入提交；离线也打开对话框（对话框显示离线态并提供手动生成）。 */
  const submitManual = useCallback(() => {
    const validation = validateBarcode(manualCode);
    if (!validation.ok) {
      setManualError(validation.message);
      return;
    }
    setManualError(null);
    openBarcodeDialog(scannedBarcodeFromValidation(validation));
  }, [manualCode, openBarcodeDialog]);

  const {
    camera,
    videoRef,
    info: cameraInfo,
    decoderStatus,
    notice: scannerNotice,
    torch,
    retry: retryCamera,
    toggleTorch,
  } = useCameraScanner(!lookup && !manualOpen, openBarcodeDialog);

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
      openBarcodeDialog(scannedBarcodeFromValidation(validation));
    } catch {
      setAlbumError("照片没有识别成功，请重试或手动输入条码。");
    } finally {
      setAlbumBusy(false);
    }
  };

  /** 顶部栏的「手动输入」从空条码开始，避免沿用上一次结果。 */
  const openManualFromTop = () => {
    setManualCode("");
    setManualError(null);
    setManualOpen(true);
  };

  /** 对话框状态：查询结果优先，离线只影响尚未取到数据的对话框。 */
  const dialogState: BarcodeProductDialogState = useMemo(() => {
    if (resolve.isError) {
      return { status: "failure", message: barcodeLookupFailureMessage(resolve.error) };
    }
    if (resolve.data) {
      const view = catalogResolveView(resolve.data);
      return view.status === "hit"
        ? { status: "hit", product: view.product }
        : { status: view.status };
    }
    if (!online) return { status: "offline" };
    return { status: "loading" };
  }, [online, resolve.data, resolve.error, resolve.isError]);

  /** 确认/手动生成都关闭对话框并进入 `/add`；仅命中携带商品字段。 */
  const continueToAdd = useCallback(
    (nextLookup: BarcodeLookup, product: CatalogProduct | null) => {
      if (!lookup) return;
      const barcode = lookup.barcode;
      setLookup(null);
      navigate(`/add?barcode=${encodeURIComponent(barcode)}`, {
        state: { barcode, product, lookup: nextLookup },
      });
    },
    [lookup, navigate],
  );

  const onConfirm = useCallback(
    (product: CatalogProduct) => continueToAdd("hit", product),
    [continueToAdd],
  );
  const onManual = useCallback(
    (nextLookup: BarcodeProductMissLookup) => continueToAdd(nextLookup, null),
    [continueToAdd],
  );

  const stage: ScanStage = lookup ? "dialog" : "scanning";

  // 取景框状态条/说明文案由页面按相机状态归纳，视觉组件只渲染。
  const viewfinderStatus =
    camera.status === "active"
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
        data-dialog={lookup ? "1" : "0"}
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
                <span>当前离线：条码查询需要联网；仍可手动生成物品并继续填写。</span>
              </p>
            )}
            <ScanViewfinder
              videoRef={videoRef}
              cameraStatus={camera.status}
              cameraMessage={camera.message}
              decoderStatus={decoderStatus}
              statusText={viewfinderStatus}
              captionText={viewfinderCaption}
              resolving={false}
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
                    : "条码放框内自动识别；识别成功会振动/提示并打开条码商品对话框"
                  : "没有相机也可以完成：识别相册里的条码、手动输入条码，或直接填写物品"}
              </span>
            </p>

            <ScanPrivacyNotice />
          </div>

          {stage === "scanning" && (
            <ScanControls
              albumBusy={albumBusy}
              onOpenAlbum={() => albumInputRef.current?.click()}
              onManualEntry={openManualFromTop}
            />
          )}

          {lookup && (
            <BarcodeProductSheet
              open
              barcode={lookup.displayBarcode}
              format={lookup.format}
              state={dialogState}
              onClose={closeDialog}
              onConfirm={onConfirm}
              onManual={onManual}
            />
          )}

          <Sheet
            open={manualOpen}
            onClose={() => setManualOpen(false)}
            title="手动输入条码"
            subtitle="包装上的 8–13 位数字，最后一位是校验位"
            footer={
              <ActionBar
                primary={{
                  label: "查询商品",
                  onClick: submitManual,
                  disabled: manualCode.length < 8,
                  icon: "search",
                  testId: "scan-manual-submit",
                }}
              />
            }
          >
            <div data-testid="scan-manual-sheet">
              <form
                className={resultStyles.modalForm}
                onSubmit={(event) => {
                  event.preventDefault();
                  submitManual();
                }}
              >
                <FormField
                  label="条码数字"
                  htmlFor="scan-manual-code"
                  error={manualError}
                  hint={
                    online
                      ? `${manualCode.length}/13 · 输入 8–13 位后会自动校验校验位。`
                      : "当前离线：查询商品需要联网；提交后可在对话框直接手动生成物品。"
                  }
                >
                  <input
                    id="scan-manual-code"
                    className="form-input tap-input"
                    value={manualCode}
                    onChange={(event) => {
                      setManualCode(event.target.value.replace(/\D/gu, "").slice(0, 13));
                      setManualError(null);
                    }}
                    inputMode="numeric"
                    autoComplete="off"
                    autoFocus
                    maxLength={13}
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
        </div>
      </div>
    </ScreenScaffold>
  );
}
