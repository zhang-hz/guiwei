import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";

import { createMemoryDataSource } from "../data/datasource/memory-datasource";
import { DataSourceProvider } from "../data/datasource/context";
import { createAppQueryClient } from "../data/query/query-client";
import { PlatformProvider } from "../platform/PlatformContext";
import { SessionProvider } from "../app/providers/SessionProvider";
import {
  buildCameraConstraints,
  describeCameraError,
  hasCameraSupport,
  openCameraStream,
  stopCameraStream,
  type MediaDevicesLike,
} from "../features/catalog/scan-camera";
import { ScanScreen } from "./Scan";

/** 假相机流：只需要 getTracks 与轨道 stop。 */
function createFakeStream() {
  const stop = vi.fn();
  const stream = {
    getTracks: () => [
      { stop },
      { stop },
    ],
  };
  return { stream: stream as unknown as MediaStream, stop };
}

function renderScan() {
  const client = createAppQueryClient({ persistence: false });
  const dataSource = createMemoryDataSource({});
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={["/scan"]}>
      <QueryClientProvider client={client}>
        <DataSourceProvider dataSource={dataSource}>
          <PlatformProvider kind="iphone">
            <SessionProvider>
              <ScanScreen />
            </SessionProvider>
          </PlatformProvider>
        </DataSourceProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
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
    // 任何失败路径都不包含“已识别/命中”这类伪造结果。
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

describe("扫码页相机降级渲染", () => {
  it("浏览器没有 mediaDevices 时展示手动输入入口，不伪造识别结果", () => {
    const html = renderScan();
    expect(html).toContain('data-testid="scan-screen"');
    expect(html).toContain('data-testid="scan-camera-video"');
    expect(html).toContain('data-testid="scan-camera-status"');
    expect(html).toContain("当前浏览器不支持相机取景");
    expect(html).toContain('data-testid="scan-manual-entry"');
    expect(html).toContain('data-testid="scan-album"');
    expect(html).toContain('data-testid="scan-album-input"');
    expect(html).toContain('data-testid="scan-camera-video"');
    expect(html).toContain('data-decoder="loading"');
    expect(html).toContain('data-testid="scan-roi"');
    expect(html).toContain("相册条码");
    // 扫码页只做实时条码扫描；拍照识图属于添加物品流程，不能出现在这里。
    expect(html).not.toContain("拍物品");
    expect(html).not.toContain('data-testid="scan-photo"');
    expect(html).not.toContain('data-testid="scan-result"');
    expect(html).not.toContain("约 1 秒");
  });

  it("mock navigator.mediaDevices 时按支持相机初始化，仍保留手动兜底", () => {
    const { stream } = createFakeStream();
    const getUserMedia = vi.fn(async (_constraints?: MediaStreamConstraints) => stream);
    const original = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    try {
      Object.defineProperty(navigator, "mediaDevices", {
        value: { getUserMedia },
        configurable: true,
      });
      const html = renderScan();
      expect(html).toContain("正在准备相机");
      expect(html).toContain('data-testid="scan-manual-entry"');
    } finally {
      if (original) Object.defineProperty(navigator, "mediaDevices", original);
      else Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it("离线时提示解析需要联网，并保留手动填写入口", () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "onLine");
    try {
      Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
      const html = renderScan();
      expect(html).toContain('data-testid="scan-offline"');
      expect(html).toContain("解析需要联网");
    } finally {
      if (original) Object.defineProperty(navigator, "onLine", original);
      else Reflect.deleteProperty(navigator, "onLine");
    }
  });

  it("渲染可关闭的隐私脚注（FR-605 文案）", () => {
    const html = renderScan();
    expect(html).toContain('data-testid="scan-privacy-note"');
    expect(html).toContain("条码查询可关闭；照片不上传商品目录");
    expect(html).toContain('data-testid="scan-privacy-dismiss"');
  });
});
