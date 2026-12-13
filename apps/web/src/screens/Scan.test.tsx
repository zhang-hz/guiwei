// @vitest-environment jsdom
/**
 * 扫码页交互与降级测试。
 *
 * 覆盖：相机能力单测、无相机仍可手输、命中后打开「条码商品」对话框、查询中骨架、
 * 确认交接 state、未收录/不可用/失败/离线的手动生成、一次弹窗一次查询、
 * 关闭后重开产生新查询，以及旧结果卡入口不再出现。
 *
 * 约束：测试只注入内存 DataSource；不触网、不启动真实相机、不运行浏览器自动化。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { CatalogProduct, ResolveResponse } from "@guiwei/shared";

import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { createAppQueryClient } from "../data/query/query-client";
import { PlatformProvider } from "../platform/PlatformContext";
import { AppError } from "../data/http/app-error";
import {
  buildCameraConstraints,
  describeCameraError,
  hasCameraSupport,
  openCameraStream,
  stopCameraStream,
  type MediaDevicesLike,
} from "../features/catalog/scan-camera";
import { ScanScreen } from "./Scan";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  window.localStorage.clear();
});

const BARCODE = "6901028089296";

/** 假相机流：只需要 getTracks 与轨道 stop。 */
function createFakeStream() {
  const stop = vi.fn();
  const stream = {
    getTracks: () => [{ stop }, { stop }],
  };
  return { stream: stream as unknown as MediaStream, stop };
}

/** 命中的系统商品夹具；manufacturer 为空时用于验证「—」。 */
function product(overrides: Partial<CatalogProduct> = {}): CatalogProduct {
  return CatalogProduct.parse({
    id: "product-scan-lamp",
    scope: "system",
    name: "山力士露营头灯",
    brand: "山力士",
    manufacturer: "山力士照明有限公司",
    description: null,
    category: "户外 / 照明",
    specs: [{ label: "亮度", value: "400lm" }],
    packaging: null,
    color: "#C9805C",
    sizeCm: [6, 5, 3],
    suggestedStock: 2,
    suggestedPlace: "次卧衣柜 · 第 1 层",
    tags: ["户外", "露营"],
    barcodes: [BARCODE],
    status: "active",
    mergedIntoId: null,
    version: 1,
    ...overrides,
  });
}

/** 构造解析响应；`hit` 时携带商品，其余为 null。 */
function resolveResponse(
  status: "hit" | "miss" | "unavailable",
  hitProduct: CatalogProduct | null = null,
): ResolveResponse {
  return ResolveResponse.parse({
    barcode: BARCODE,
    format: "ean13",
    status,
    product: hitProduct,
    fallback: hitProduct ? null : "manual",
    message: hitProduct ? null : "服务端说明不进入用户界面",
  });
}

type ReadResultOf<T> = { data: T; etag: null; notModified: false };

/** 只读结果包装。 */
function readResult<T>(data: T): ReadResultOf<T> {
  return { data, etag: null, notModified: false };
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <span data-testid="location-path">{location.pathname + location.search}</span>
      <span data-testid="location-state">{JSON.stringify(location.state)}</span>
    </>
  );
}

interface RenderOptions {
  entry?: string;
  resolve?: () => Promise<ReadResultOf<ResolveResponse>>;
}

/**
 * 渲染扫码页与 `/add` 探针。
 *
 * 必须先在 body 里放 `.app`：共享 Sheet 通过 portal 挂到 `.app`，否则对话框不会出现。
 * 用 Routes 让确认后扫码页真正卸载，避免测试里继续渲染取景页干扰断言。
 */
function renderScan(options: RenderOptions = {}) {
  const resolveMock = vi.fn(
    options.resolve ?? (async () => readResult(resolveResponse("hit", product()))),
  );
  const dataSource = createMemoryDataSource({
    catalog: { resolve: resolveMock as never },
  });
  const queryClient = createAppQueryClient({ persistence: false });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);

  render(
    <MemoryRouter initialEntries={[options.entry ?? "/scan"]}>
      <QueryClientProvider client={queryClient}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <Routes>
              <Route path="/scan" element={<ScanScreen />} />
              <Route path="/add" element={<LocationProbe />} />
            </Routes>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );

  return { resolveMock };
}

/** 读取路由交接的 state。 */
function routeState(): Record<string, unknown> {
  return JSON.parse(screen.getByTestId("location-state").textContent ?? "null") as Record<
    string,
    unknown
  >;
}

describe("相机能力判定", () => {
  it("没有 getUserMedia 时不支持相机", () => {
    expect(hasCameraSupport(undefined)).toBe(false);
    expect(hasCameraSupport(null)).toBe(false);
    expect(hasCameraSupport({} as MediaDevicesLike)).toBe(false);
  });

  it("调用 getUserMedia 时请求后置相机、1080p 与连续对焦", async () => {
    const { stream } = createFakeStream();
    const getUserMedia = vi.fn(async (_constraints?: MediaStreamConstraints) => stream);
    const mediaDevices = { getUserMedia } as unknown as MediaDevicesLike;

    await expect(openCameraStream(mediaDevices)).resolves.toBe(stream);
    const constraints = getUserMedia.mock.calls[0]![0] as {
      audio: boolean;
      video: ReturnType<typeof buildCameraConstraints>;
    };
    expect(constraints.audio).toBe(false);
    expect(constraints.video.facingMode).toEqual({ ideal: "environment" });
    expect(constraints.video.width).toEqual({ ideal: 1920 });
    expect(constraints.video.height).toEqual({ ideal: 1080 });
    expect(constraints.video.advanced).toEqual([
      { focusMode: "continuous" },
      { exposureMode: "continuous" },
      { whiteBalanceMode: "continuous" },
    ]);
    expect(hasCameraSupport(mediaDevices)).toBe(true);
  });

  it("权限拒绝/无相机/被占用都有可读降级原因", () => {
    expect(describeCameraError({ name: "NotAllowedError" }).status).toBe("denied");
    expect(describeCameraError({ name: "NotAllowedError" }).message).toContain("手动输入条码");
    expect(describeCameraError({ name: "NotFoundError" }).message).toContain("没有找到");
    expect(describeCameraError({ name: "NotReadableError" }).message).toContain("占用");
    expect(describeCameraError(new Error("boom")).status).toBe("error");
    for (const error of [
      { name: "NotAllowedError" },
      { name: "NotFoundError" },
      { name: "NotReadableError" },
      new Error("boom"),
    ]) {
      expect(describeCameraError(error).message).not.toContain("已识别");
    }
  });

  it("停止相机流会停止所有轨道", () => {
    const { stream, stop } = createFakeStream();
    stopCameraStream(stream);
    expect(stop).toHaveBeenCalledTimes(2);
    stopCameraStream(null);
  });
});

describe("扫码页取景降级", () => {
  it("浏览器没有 mediaDevices 时展示手动输入入口，不伪造识别结果", async () => {
    Reflect.deleteProperty(navigator, "mediaDevices");
    renderScan();

    expect(await screen.findByTestId("scan-screen")).toBeTruthy();
    expect(screen.getByTestId("scan-camera-video")).toBeTruthy();
    expect(screen.getByTestId("scan-camera-status")).toBeTruthy();
    expect(screen.getByText(/当前浏览器不支持相机取景/u)).toBeTruthy();
    expect(screen.getByTestId("scan-manual-entry")).toBeTruthy();
    expect(screen.getByTestId("scan-manual-open")).toBeTruthy();
    expect(screen.getByTestId("scan-album")).toBeTruthy();
    expect(screen.getByTestId("scan-album-input")).toBeTruthy();
    expect(screen.queryByTestId("scan-result")).toBeNull();
    expect(screen.queryByTestId("scan-photo")).toBeNull();
    expect(screen.queryByText("拍物品")).toBeNull();
  });

  it("离线时提示查询需要联网，并保留手动输入入口", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    try {
      renderScan();
      expect(await screen.findByTestId("scan-offline")).toBeTruthy();
      expect(screen.getByText(/条码查询需要联网/u)).toBeTruthy();
      expect(screen.getByTestId("scan-manual-entry")).toBeTruthy();
    } finally {
      if (original) Object.defineProperty(navigator, "onLine", original);
      else Reflect.deleteProperty(navigator, "onLine");
    }
  });

  it("渲染可关闭的隐私脚注", async () => {
    renderScan();
    expect(await screen.findByTestId("scan-privacy-note")).toBeTruthy();
    expect(screen.getByText("商品条码只用于查询商品资料。")).toBeTruthy();
    expect(screen.getByTestId("scan-privacy-dismiss")).toBeTruthy();
  });
});

describe("条码商品对话框", () => {
  it("命中后立即打开对话框，表格三列显示商品并只查询一次", async () => {
    const { resolveMock } = renderScan({ entry: `/scan?barcode=${BARCODE}` });

    expect(await screen.findByTestId("barcode-product-sheet")).toBeTruthy();
    expect((await screen.findByTestId("barcode-product-name")).textContent).toBe("山力士露营头灯");
    expect(screen.getByTestId("barcode-product-brand").textContent).toBe("山力士");
    expect(screen.getByTestId("barcode-product-manufacturer").textContent).toBe(
      "山力士照明有限公司",
    );
    expect(screen.getByTestId("barcode-product-format").textContent).toBe("EAN-13");
    expect(screen.getByTestId("barcode-product-digits").textContent).toBe("6 901028 089296");
    const graphic = screen.getByTestId("barcode-product-sheet").querySelector("svg[role='img']");
    expect(graphic?.getAttribute("aria-label")).toBe(`EAN-13 条码，${BARCODE}`);
    expect(screen.getByTestId("barcode-product-primary").textContent).toContain("确认生成物品");
    expect(resolveMock).toHaveBeenCalledTimes(1);

    // 原生表格与三列列头是可访问性契约。
    expect(screen.getByTestId("barcode-product-table").tagName).toBe("TABLE");
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "名称",
      "品牌",
      "厂家",
    ]);
    expect(screen.getByRole("dialog")).toBeTruthy();

    // 旧结果卡/目录/模型/建议信息入口不再出现。
    expect(screen.queryByTestId("scan-result")).toBeNull();
    expect(screen.queryByTestId("scan-result-name")).toBeNull();
    expect(screen.queryByTestId("scan-result-confirm")).toBeNull();
    expect(screen.queryByTestId("scan-result-catalog-add")).toBeNull();
    expect(screen.queryByTestId("scan-result-model")).toBeNull();
    expect(screen.queryByTestId("scan-miss")).toBeNull();
    expect(screen.queryByText("建议库存")).toBeNull();
    expect(screen.queryByText("生成同款模型")).toBeNull();
    expect(screen.queryByText("加入家庭商品目录")).toBeNull();
    expect(screen.queryByText("确认并填写")).toBeNull();
  });

  it("命中但厂家为空时显示「—」，名称与品牌保留", async () => {
    renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: async () => readResult(resolveResponse("hit", product({ manufacturer: null }))),
    });

    expect((await screen.findByTestId("barcode-product-name")).textContent).toBe("山力士露营头灯");
    expect(screen.getByTestId("barcode-product-brand").textContent).toBe("山力士");
    expect(screen.getByTestId("barcode-product-manufacturer").getAttribute("data-empty")).toBe("1");
  });

  it("查询中显示条码与三行骨架，主按钮禁用并说明正在查询", async () => {
    let release!: (value: ReadResultOf<ResolveResponse>) => void;
    const pending = new Promise<ReadResultOf<ResolveResponse>>((resolve) => {
      release = resolve;
    });
    const { resolveMock } = renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: () => pending,
    });

    await screen.findByTestId("barcode-product-sheet");
    expect(screen.getAllByTestId(/^barcode-product-skeleton-/u)).toHaveLength(3);
    expect(
      (screen.getByTestId("barcode-product-digits").textContent ?? "").replace(/\s/gu, ""),
    ).toBe(BARCODE);
    const primary = screen.getByTestId("barcode-product-primary") as HTMLButtonElement;
    expect(primary.disabled).toBe(true);
    expect(primary.textContent).toContain("正在查询商品信息");
    expect(screen.getByTestId("barcode-product-status").textContent).toContain(
      "正在查询商品信息……",
    );
    expect(resolveMock).toHaveBeenCalledTimes(1);

    await act(async () => release(readResult(resolveResponse("hit", product()))));
    expect((await screen.findByTestId("barcode-product-name")).textContent).toBe("山力士露营头灯");
  });

  it("确认生成物品关闭对话框并带 { barcode, product, lookup } 路由 state 进入 /add", async () => {
    renderScan({ entry: `/scan?barcode=${BARCODE}` });
    await screen.findByTestId("barcode-product-name");

    fireEvent.click(screen.getByTestId("barcode-product-primary"));

    await waitFor(() =>
      expect(screen.getByTestId("location-path").textContent).toBe(`/add?barcode=${BARCODE}`),
    );
    expect(routeState()).toMatchObject({
      barcode: BARCODE,
      lookup: "hit",
      product: { id: "product-scan-lamp", name: "山力士露营头灯" },
    });
    expect(screen.queryByTestId("barcode-product-sheet")).toBeNull();
  });

  it("未收录时表格三列「—」，手动生成保留条码且不携带商品", async () => {
    renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: async () => readResult(resolveResponse("miss")),
    });

    await screen.findByTestId("barcode-product-sheet");
    await waitFor(() =>
      expect(screen.getByTestId("barcode-product-primary").textContent).toContain("手动生成物品"),
    );
    expect(screen.getByTestId("barcode-product-name").getAttribute("data-empty")).toBe("1");
    expect(screen.getByTestId("barcode-product-brand").getAttribute("data-empty")).toBe("1");
    expect(screen.getByTestId("barcode-product-manufacturer").getAttribute("data-empty")).toBe("1");
    expect(screen.getByTestId("barcode-product-status").textContent).toContain(
      "没查到这个条码的商品，可以手动填写",
    );

    fireEvent.click(screen.getByTestId("barcode-product-primary"));
    await waitFor(() =>
      expect(screen.getByTestId("location-path").textContent).toBe(`/add?barcode=${BARCODE}`),
    );
    expect(routeState()).toMatchObject({ barcode: BARCODE, lookup: "miss", product: null });
  });

  it("目录不可用时手动生成，lookup 为 unavailable", async () => {
    renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: async () => readResult(resolveResponse("unavailable")),
    });

    await screen.findByTestId("barcode-product-sheet");
    await waitFor(() => expect(screen.getByTestId("barcode-product-status").textContent).toContain(
      "商品目录暂时不可用，可以手动填写",
    ));
    fireEvent.click(screen.getByTestId("barcode-product-primary"));

    await waitFor(() =>
      expect(screen.getByTestId("location-path").textContent).toBe(`/add?barcode=${BARCODE}`),
    );
    expect(routeState()).toMatchObject({ barcode: BARCODE, lookup: "unavailable", product: null });
  });

  it("查询失败不提供再次查询，手动生成映射为 unavailable", async () => {
    const { resolveMock } = renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: async () => {
        throw new AppError({ code: "INTERNAL", status: 500, title: "内部错误" });
      },
    });

    await screen.findByTestId("barcode-product-sheet");
    await waitFor(() =>
      expect(screen.getByTestId("barcode-product-status").textContent).toContain(
        "商品查询失败，可以手动填写",
      ),
    );
    expect(resolveMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("scan-retry")).toBeNull();
    expect(screen.queryByText(/再次查询/u)).toBeNull();
    expect(screen.getByTestId("barcode-product-primary").textContent).toContain("手动生成物品");

    fireEvent.click(screen.getByTestId("barcode-product-primary"));
    await waitFor(() =>
      expect(screen.getByTestId("location-path").textContent).toBe(`/add?barcode=${BARCODE}`),
    );
    expect(routeState()).toMatchObject({ barcode: BARCODE, lookup: "unavailable", product: null });
  });

  it("429 限流显示可读原因且只查询一次", async () => {
    const { resolveMock } = renderScan({
      entry: `/scan?barcode=${BARCODE}`,
      resolve: async () => {
        throw new AppError({ code: "RATE_LIMITED", status: 429, title: "限流" });
      },
    });

    await screen.findByTestId("barcode-product-sheet");
    await waitFor(() =>
      expect(screen.getByTestId("barcode-product-status").textContent).toContain(
        "查询过于频繁，请稍后再试",
      ),
    );
    expect(resolveMock).toHaveBeenCalledTimes(1);
  });

  it("离线时打开对话框但不发起查询，只提供手动生成", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    try {
      const { resolveMock } = renderScan({ entry: `/scan?barcode=${BARCODE}` });

      await screen.findByTestId("barcode-product-sheet");
      await waitFor(() =>
        expect(screen.getByTestId("barcode-product-status").textContent).toContain(
          "离线时不能查询商品，联网后可重新扫码",
        ),
      );
      expect(resolveMock).not.toHaveBeenCalled();
      expect(screen.getByTestId("barcode-product-primary").textContent).toContain("手动生成物品");
    } finally {
      if (original) Object.defineProperty(navigator, "onLine", original);
      else Reflect.deleteProperty(navigator, "onLine");
    }
  });

  it("关闭后重新手输同一条码会产生新的一次查询", async () => {
    const { resolveMock } = renderScan();

    await screen.findByTestId("scan-screen");
    fireEvent.click(screen.getByTestId("scan-manual-open"));
    await screen.findByTestId("scan-manual-input");
    fireEvent.change(screen.getByTestId("scan-manual-input"), {
      target: { value: BARCODE },
    });
    fireEvent.click(screen.getByTestId("scan-manual-submit"));
    await screen.findByTestId("barcode-product-name");
    expect(resolveMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("barcode-product-rescan"));
    await waitFor(() => expect(screen.queryByTestId("barcode-product-sheet")).toBeNull());

    fireEvent.click(screen.getByTestId("scan-manual-open"));
    await screen.findByTestId("scan-manual-input");
    fireEvent.change(screen.getByTestId("scan-manual-input"), {
      target: { value: BARCODE },
    });
    fireEvent.click(screen.getByTestId("scan-manual-submit"));
    await screen.findByTestId("barcode-product-name");
    expect(resolveMock).toHaveBeenCalledTimes(2);
  });
});
