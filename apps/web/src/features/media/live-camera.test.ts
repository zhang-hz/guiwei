import { describe, expect, it, vi } from "vitest";

import {
  CameraCaptureError,
  attachLiveCameraStream,
  buildCameraConstraints,
  captureCameraFile,
  captureFileName,
  captureFrameFile,
  captureFrameSize,
  centerCropSquarePhoto,
  describeCaptureError,
  describeLiveCameraError,
  formatLiveCameraInfo,
  hasLiveCameraSupport,
  openLiveCameraStream,
  readLiveCameraInfo,
  requestContinuousFocus,
  setCameraTorch,
  type LiveVideoElement,
} from "./live-camera";

/** 假视频帧：`captureFrameFile` 只读取尺寸与就绪状态。 */
function fakeVideo(width = 1200, height = 900, readyState = 4) {
  return { videoWidth: width, videoHeight: height, readyState } as HTMLVideoElement;
}

/** 假 canvas：记录绘制尺寸与编码类型，按浏览器能力返回 WebP 或退化为 PNG。 */
function fakeCanvas(options: { webpSupported?: boolean } = {}) {
  const drawImage = vi.fn();
  const encodes: Array<{ type?: string; quality?: number }> = [];
  return {
    canvas: {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (
        callback: (blob: Blob | null) => void,
        type?: string,
        quality?: number,
      ) => {
        encodes.push({ type, quality });
        if (type === "image/webp" && options.webpSupported === false) {
          callback(new Blob(["png"], { type: "image/png" }));
          return;
        }
        callback(new Blob(["image"], { type: type ?? "image/jpeg" }));
      },
    },
    drawImage,
    encodes,
  };
}

/** 假视频元素：只实现 attach 用到的属性/事件。 */
function fakeVideoElement(readyState = 2) {
  const play = vi.fn(async () => undefined);
  return {
    video: {
      srcObject: null,
      playsInline: false,
      muted: false,
      autoplay: false,
      readyState,
      play,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as LiveVideoElement,
    play,
  };
}

/** 假媒体流：只实现读取视频轨道。 */
function fakeStream(track: Record<string, unknown> | null = null): MediaStream {
  return {
    getVideoTracks: () => (track ? [track] : []),
    getTracks: () => (track ? [track] : []),
  } as unknown as MediaStream;
}

describe("相机能力判定", () => {
  it("没有 getUserMedia 时不支持相机", () => {
    expect(hasLiveCameraSupport(undefined)).toBe(false);
    expect(hasLiveCameraSupport(null)).toBe(false);
    expect(hasLiveCameraSupport({} as never)).toBe(false);
  });

  it("权限拒绝/无相机/被占用/不支持都有可读降级原因", () => {
    expect(describeLiveCameraError({ name: "NotAllowedError" })).toMatchObject({
      status: "denied",
    });
    expect(describeLiveCameraError({ name: "NotFoundError" }).message).toContain("没有找到");
    expect(describeLiveCameraError({ name: "NotReadableError" }).message).toContain("占用");
    expect(describeLiveCameraError({ name: "NotSupportedError" }).status).toBe("unsupported");
    expect(describeLiveCameraError(new Error("boom")).status).toBe("error");
    expect(describeLiveCameraError({ name: "NotAllowedError" }, "从相册选择").message).toContain(
      "从相册选择",
    );
  });
});

describe("相机约束", () => {
  it("请求 1920×1080、后置相机与连续对焦/曝光/白平衡", () => {
    expect(buildCameraConstraints()).toEqual({
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
      advanced: [
        { focusMode: "continuous" },
        { exposureMode: "continuous" },
        { whiteBalanceMode: "continuous" },
      ],
    });
    expect(buildCameraConstraints({ facingMode: "user", width: 1280, height: 720 })).toMatchObject({
      facingMode: { ideal: "user" },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    });
    const withoutAdvanced = buildCameraConstraints({ includeAdvanced: false });
    expect(withoutAdvanced.advanced).toBeUndefined();
    expect(withoutAdvanced.width).toEqual({ ideal: 1920 });
  });

  it("把高质量约束传给 getUserMedia 且不要音频", async () => {
    const stream = fakeStream();
    const getUserMedia = vi.fn(async () => stream);
    await expect(openLiveCameraStream({ getUserMedia } as never)).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledWith({
      video: buildCameraConstraints(),
      audio: false,
    });
  });

  it("高级约束被拒时先保留 1080p 去掉 advanced，再不行才退回最小约束", async () => {
    const stream = fakeStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce({ name: "OverconstrainedError" })
      .mockResolvedValueOnce(stream);
    await expect(openLiveCameraStream({ getUserMedia })).resolves.toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1]![0]).toEqual({
      video: buildCameraConstraints({ includeAdvanced: false }),
      audio: false,
    });

    const fallbackStream = fakeStream();
    const strict = vi
      .fn()
      .mockRejectedValueOnce({ name: "OverconstrainedError" })
      .mockRejectedValueOnce({ name: "OverconstrainedError" })
      .mockResolvedValueOnce(fallbackStream);
    await expect(openLiveCameraStream({ getUserMedia: strict })).resolves.toBe(fallbackStream);
    expect(strict).toHaveBeenCalledTimes(3);
    expect(strict.mock.calls[2]![0]).toEqual({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
  });

  it("权限拒绝等错误原样抛出，不做二次尝试", async () => {
    const getUserMedia = vi.fn().mockRejectedValue({ name: "NotAllowedError" });
    await expect(openLiveCameraStream({ getUserMedia })).rejects.toMatchObject({
      name: "NotAllowedError",
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
});

describe("取景信息与手电筒", () => {
  it("读取实际分辨率/连续对焦/手电筒能力并格式化", () => {
    const stream = fakeStream({
      label: "Back Camera",
      getSettings: () => ({ width: 1920, height: 1080, focusMode: "continuous" }),
      getCapabilities: () => ({ torch: true }),
    });
    const info = readLiveCameraInfo(stream);
    expect(info).toEqual({
      width: 1920,
      height: 1080,
      focusMode: "continuous",
      torchSupported: true,
      label: "Back Camera",
    });
    expect(formatLiveCameraInfo(info)).toBe("1920×1080 · 连续对焦");
    expect(readLiveCameraInfo(null)).toMatchObject({ width: null, torchSupported: false });
  });

  it("流建立后补强连续对焦/曝光/白平衡，失败不改变相机状态", async () => {
    const applyConstraints = vi.fn(async () => undefined);
    await requestContinuousFocus(fakeStream({ applyConstraints }));
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [
        { focusMode: "continuous" },
        { exposureMode: "continuous" },
        { whiteBalanceMode: "continuous" },
      ],
    });
    const failing = fakeStream({
      applyConstraints: vi.fn().mockRejectedValue(new Error("unsupported")),
    });
    await expect(requestContinuousFocus(failing)).resolves.toBeUndefined();
    await expect(requestContinuousFocus(null)).resolves.toBeUndefined();
  });

  it("轨道声明支持时应用 torch 高级约束", async () => {
    const applyConstraints = vi.fn(async () => undefined);
    const stream = fakeStream({ getCapabilities: () => ({ torch: true }), applyConstraints });
    await expect(setCameraTorch(stream, true)).resolves.toBe("applied");
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
  });

  it("不支持或调用失败时不谎报已打开", async () => {
    const unsupported = fakeStream({ getCapabilities: () => ({ torch: false }) });
    await expect(setCameraTorch(unsupported, true)).resolves.toBe("unsupported");
    const failing = fakeStream({
      getCapabilities: () => ({ torch: true }),
      applyConstraints: vi.fn().mockRejectedValue(new Error("denied")),
    });
    await expect(setCameraTorch(failing, true)).resolves.toBe("failed");
    await expect(setCameraTorch(null, true)).resolves.toBe("unsupported");
  });
});

describe("取景挂载", () => {
  it("设置 playsInline/muted/autoplay 并在 readyState 就绪后放行", async () => {
    const { video, play } = fakeVideoElement(2);
    const stream = fakeStream();
    await attachLiveCameraStream(video, stream);
    expect(video.srcObject).toBe(stream);
    expect(video.playsInline).toBe(true);
    expect(video.muted).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("首帧超时不会抛出（由扫描/快门按 readyState 再次校验）", async () => {
    const { video } = fakeVideoElement(0);
    video.addEventListener = vi.fn();
    video.removeEventListener = vi.fn();
    await expect(attachLiveCameraStream(video, fakeStream(), 10)).resolves.toBeUndefined();
  });
});

describe("单帧拍照", () => {
  it("中心裁切为正方形，边长不超过 2560", () => {
    expect(captureFrameSize(1200, 900)).toEqual({ width: 900, height: 900 });
    expect(captureFrameSize(3200, 1600)).toEqual({ width: 1600, height: 1600 });
    expect(captureFrameSize(400, 800)).toEqual({ width: 400, height: 400 });
    expect(() => captureFrameSize(0, 100)).toThrow(CameraCaptureError);
  });

  it("真实抓帧生成 WebP File 并调用 canvas 绘制", async () => {
    const { canvas, drawImage } = fakeCanvas();
    const file = await captureFrameFile(fakeVideo(), {
      createCanvas: () => canvas,
      now: () => 1234,
    });
    expect(file.type).toBe("image/webp");
    expect(file.name).toMatch(/^item-photo-[a-z0-9]+\.webp$/u);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 150, 0, 900, 900, 0, 0, 900, 900);
  });

  it("浏览器不支持 WebP 编码时回退 JPEG，绝不把 JPEG 声明为 WebP", async () => {
    const { canvas, encodes } = fakeCanvas({ webpSupported: false });
    const file = await captureFrameFile(fakeVideo(), {
      createCanvas: () => canvas,
      now: () => 1234,
    });
    expect(file.type).toBe("image/jpeg");
    expect(file.name).toBe("item-photo-ya.jpg");
    expect(encodes.map((entry) => entry.type)).toEqual(["image/webp", "image/jpeg"]);
  });

  it("画面未就绪/编码失败给出可读错误，不返回假照片", async () => {
    await expect(captureFrameFile(fakeVideo(0, 0, 0))).rejects.toThrow("还没有准备好");
    const failed = fakeCanvas();
    failed.canvas.toBlob = (callback: (blob: Blob | null) => void) => callback(null);
    await expect(
      captureFrameFile(fakeVideo(100, 100), { createCanvas: () => failed.canvas }),
    ).rejects.toThrow("照片生成失败");
  });

  it("文件名稳定且可注入；未知错误有通用降级文案", () => {
    expect(captureFileName(0)).toBe("item-photo-0.webp");
    expect(captureFileName(0, "jpg")).toBe("item-photo-0.jpg");
    expect(describeCaptureError(new Error("boom"))).toContain("没有拍下来");
    expect(describeCaptureError(new CameraCaptureError("CAPTURE_FAILED", "照片生成失败"))).toBe(
      "照片生成失败",
    );
  });
});

describe("完整照片优先（ImageCapture）", () => {
  it("可用时解码 ImageCapture.takePhoto 并按最长边 2560 中心裁切", async () => {
    const blob = new Blob(["photo"], { type: "image/jpeg" });
    const { canvas, drawImage } = fakeCanvas();
    const imageSource = {} as unknown as CanvasImageSource;
    const file = await captureCameraFile(fakeVideo(4000, 3000), {
      videoTrack: {} as MediaStreamTrack,
      createImageCapture: () => ({ takePhoto: async () => blob }),
      loadImage: async () => ({ source: imageSource, width: 4000, height: 3000 }),
      createCanvas: () => canvas,
      now: () => 1,
    });
    expect(file.name).toBe("item-photo-1.webp");
    expect(file.type).toBe("image/webp");
    expect(drawImage).toHaveBeenCalledWith(imageSource, 500, 0, 3000, 3000, 0, 0, 2560, 2560);
  });

  it("ImageCapture 报错时回退到 canvas 视频帧", async () => {
    const { canvas, drawImage } = fakeCanvas();
    const file = await captureCameraFile(fakeVideo(4000, 3000), {
      videoTrack: {} as MediaStreamTrack,
      createImageCapture: () => ({
        takePhoto: async () => {
          throw new Error("not supported");
        },
      }),
      createCanvas: () => canvas,
    });
    expect(file.type).toBe("image/webp");
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 500, 0, 3000, 3000, 0, 0, 2560, 2560);
  });

  it("ImageCapture 返回不可上传格式（HEIC）时回退到抓帧", async () => {
    const { canvas, drawImage } = fakeCanvas();
    const file = await captureCameraFile(fakeVideo(800, 600), {
      videoTrack: {} as MediaStreamTrack,
      createImageCapture: () => ({
        takePhoto: async () => new Blob(["heic"], { type: "image/heic" }),
      }),
      createCanvas: () => canvas,
    });
    expect(file.type).toBe("image/webp");
    expect(drawImage).toHaveBeenCalled();
  });
});

describe("系统相机文件（capture 输入）", () => {
  it("中心裁切为 1:1 WebP，并把最长边限制在 2560", async () => {
    const { canvas, drawImage } = fakeCanvas();
    const imageSource = {} as unknown as CanvasImageSource;
    const file = await centerCropSquarePhoto(
      new File(["photo"], "IMG_0001.jpeg", { type: "image/jpeg" }),
      {
        loadImage: async () => ({ source: imageSource, width: 4000, height: 3000 }),
        createCanvas: () => canvas,
        now: () => 7,
      },
    );
    expect(file.name).toBe("item-photo-7.webp");
    expect(file.type).toBe("image/webp");
    expect(drawImage).toHaveBeenCalledWith(imageSource, 500, 0, 3000, 3000, 0, 0, 2560, 2560);
  });

  it("解码失败时抛出可读错误", async () => {
    await expect(
      centerCropSquarePhoto(new File(["broken"], "broken.jpg", { type: "image/jpeg" }), {
        loadImage: async () => null,
      }),
    ).rejects.toThrow("照片无法处理");
  });
});
