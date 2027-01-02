import { describe, expect, it, vi } from "vitest";

import { precheckUploadFile } from "./precheck";
import {
  canTransition,
  createUploadTask,
  reduceUploadTask,
  UPLOAD_TRANSITIONS,
} from "./upload-machine";

describe("precheckUploadFile", () => {
  it("接受契约白名单内的图片并归一化 MIME", () => {
    const result = precheckUploadFile({
      fileName: "photo.JPG",
      mime: "IMAGE/JPEG",
      sizeBytes: 1024,
      kind: "item_photo",
    });
    expect(result).toEqual({ ok: true, mime: "image/jpeg" });
  });

  it("拒绝非白名单类型", () => {
    const result = precheckUploadFile({
      fileName: "doc.pdf",
      mime: "application/pdf",
      sizeBytes: 1024,
      kind: "item_photo",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("UNSUPPORTED_FORMAT");
  });

  it("头像使用 5MB 上限，普通图片为 100MB", () => {
    const sixMb = 6 * 1024 * 1024;
    expect(precheckUploadFile({ fileName: "a.png", mime: "image/png", sizeBytes: sixMb, kind: "avatar" }).ok).toBe(false);
    expect(precheckUploadFile({ fileName: "a.png", mime: "image/png", sizeBytes: sixMb, kind: "item_photo" }).ok).toBe(true);
    const tooLarge = precheckUploadFile({ fileName: "a.png", mime: "image/png", sizeBytes: 101 * 1024 * 1024, kind: "item_photo" });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("拒绝空文件", () => {
    const result = precheckUploadFile({ fileName: "a.png", mime: "image/png", sizeBytes: 0, kind: "item_photo" });
    expect(result.ok).toBe(false);
  });
});

describe("上传状态机", () => {
  function advanceToUploading() {
    let task = createUploadTask("local-1");
    task = reduceUploadTask(task, {
      type: "select",
      fileName: "a.png",
      mime: "image/png",
      sizeBytes: 100,
      kind: "item_photo",
    });
    task = reduceUploadTask(task, { type: "creating" });
    task = reduceUploadTask(task, { type: "session-created", uploadId: "up_1", contentUrl: "/content" });
    return task;
  }

  it("正常链路：selecting → uploading → completing → done", () => {
    let task = advanceToUploading();
    expect(task.status).toBe("uploading");
    task = reduceUploadTask(task, { type: "progress", receivedBytes: 50 });
    expect(task.progress).toBeCloseTo(0.5);
    task = reduceUploadTask(task, { type: "progress", receivedBytes: 500 });
    expect(task.progress).toBe(1);
    task = reduceUploadTask(task, { type: "content-written" });
    expect(task.status).toBe("completing");
    task = reduceUploadTask(task, { type: "completed", fileId: "fil_1" });
    expect(task.status).toBe("done");
    expect(task.fileId).toBe("fil_1");
  });

  it("乱序/非法迁移被忽略而不是抛错", () => {
    const idle = createUploadTask("local-2");
    const completedTooEarly = reduceUploadTask(idle, { type: "completed", fileId: "fil_x" });
    expect(completedTooEarly.status).toBe("idle");

    const uploading = advanceToUploading();
    const backward = reduceUploadTask(uploading, { type: "session-created", uploadId: "up_2", contentUrl: "/c2" });
    expect(backward.status).toBe("uploading");
  });

  it("失败可从 creating 重试，取消与终态不可回退", () => {
    let task = createUploadTask("local-3");
    task = reduceUploadTask(task, { type: "select", fileName: "a.png", mime: "image/png", sizeBytes: 1, kind: "item_photo" });
    task = reduceUploadTask(task, { type: "failed", code: "INTERNAL", message: "断网" });
    expect(task.status).toBe("failed");
    task = reduceUploadTask(task, { type: "cancel" });
    expect(task.status).toBe("canceled");
    expect(reduceUploadTask(task, { type: "cancel" }).status).toBe("canceled");
    expect(canTransition("done", "uploading")).toBe(false);
  });

  it("迁移表覆盖全部状态", () => {
    for (const status of Object.keys(UPLOAD_TRANSITIONS)) {
      expect(Array.isArray(UPLOAD_TRANSITIONS[status as keyof typeof UPLOAD_TRANSITIONS])).toBe(true);
    }
  });
});

describe("上传编排", () => {
  it("成功上传返回 done 并传递哈希与会话信息", async () => {
    const { UploadClient } = await import("./upload-client");
    const createUpload = vi.fn(async () => ({
      data: { uploadId: "up_1", contentUrl: "/api/v1/media/uploads/up_1/content" },
      etag: null,
      replayed: false,
    }));
    const completeUpload = vi.fn(async () => ({
      data: { fileId: "fil_1", kind: "item_photo", state: "committed" },
      etag: null,
      replayed: false,
    }));
    const abortUpload = vi.fn(async () => ({ data: {}, etag: null, replayed: false }));
    const write = vi.fn(async () => undefined);
    const events: string[] = [];
    const client = new UploadClient(
      {
        createUpload: createUpload as never,
        completeUpload: completeUpload as never,
        abortUpload: abortUpload as never,
      },
      { write: write as never },
    );

    const task = await client.upload(
      {
        fileName: "a.png",
        mime: "image/png",
        sizeBytes: 3,
        data: new Blob(["abc"], { type: "image/png" }),
      },
      {
        kind: "item_photo",
        localId: "local-4",
        onTaskChange: (next) => events.push(next.status),
      },
    );

    expect(task.status).toBe("done");
    expect(task.fileId).toBe("fil_1");
    expect(createUpload).toHaveBeenCalledOnce();
    expect(completeUpload).toHaveBeenCalledOnce();
    expect(events).toEqual(["selecting", "creating", "uploading", "completing", "done"]);
  });

  it("预检失败不创建会话", async () => {
    const { UploadClient } = await import("./upload-client");
    const createUpload = vi.fn();
    const client = new UploadClient(
      {
        createUpload: createUpload as never,
        completeUpload: vi.fn() as never,
        abortUpload: vi.fn() as never,
      },
      { write: vi.fn() as never },
    );

    const task = await client.upload(
      { fileName: "a.pdf", mime: "application/pdf", sizeBytes: 10, data: new Blob(["x"]) },
      { kind: "item_photo", localId: "local-5" },
    );

    expect(task.status).toBe("failed");
    expect(createUpload).not.toHaveBeenCalled();
  });

  it("内容写入失败保留会话并允许续传", async () => {
    const { UploadClient } = await import("./upload-client");
    const createUpload = vi.fn();
    const write = vi.fn(async () => {
      throw new Error("network down");
    });
    const client = new UploadClient(
      {
        createUpload: createUpload as never,
        completeUpload: vi.fn() as never,
        abortUpload: vi.fn() as never,
      },
      { write: write as never },
    );

    const task = await client.upload(
      { fileName: "a.png", mime: "image/png", sizeBytes: 1, data: new Blob(["a"]) },
      {
        kind: "item_photo",
        localId: "local-6",
        resumeFrom: {
          localId: "local-6",
          fileName: "a.png",
          mime: "image/png",
          sizeBytes: 1,
          kind: "item_photo",
          status: "failed",
          progress: 0,
          uploadId: "up_existing",
          contentUrl: "/api/v1/media/uploads/up_existing/content",
        },
      },
    );

    expect(task.status).toBe("failed");
    expect(createUpload).not.toHaveBeenCalled();
  });

  it("上传前规范化 WebP，创建会话与写入使用转换后的字节与摘要", async () => {
    const { UploadClient } = await import("./upload-client");
    const converted = new File([new Uint8Array([9, 8, 7])], "photo.webp", { type: "image/webp" });
    const normalize = vi.fn(async () => ({ file: converted, converted: true }));
    const createUpload = vi.fn(async (_input: unknown, _options?: unknown) => ({
      data: { uploadId: "up_conv", contentUrl: "/api/v1/media/uploads/up_conv/content" },
      etag: null,
      replayed: false,
    }));
    const completeUpload = vi.fn(async (_uploadId: string, _input: unknown, _options?: unknown) => ({
      data: { fileId: "fil_conv", kind: "item_photo", state: "committed", derivatives: {} },
      etag: null,
      replayed: false,
    }));
    const write = vi.fn(async () => undefined);
    const client = new UploadClient(
      {
        createUpload: createUpload as never,
        completeUpload: completeUpload as never,
        abortUpload: vi.fn() as never,
      },
      { write: write as never },
      normalize as never,
    );

    const task = await client.upload(
      {
        fileName: "photo.jpg",
        mime: "image/jpeg",
        sizeBytes: 10,
        data: new Blob(["0123456789"], { type: "image/jpeg" }),
      },
      { kind: "item_photo", localId: "local-conv" },
    );

    expect(task.status).toBe("done");
    expect(normalize).toHaveBeenCalledOnce();
    expect(createUpload).toHaveBeenCalledWith(
      expect.objectContaining({ fileName: "photo.webp", mime: "image/webp", sizeBytes: 3 }),
      expect.anything(),
    );
    const createInput = createUpload.mock.calls[0]?.[0] as { sha256: string };
    const completeInput = completeUpload.mock.calls[0]?.[1] as { sha256: string };
    expect(completeInput.sha256).toBe(createInput.sha256);
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ data: converted }));
  });
});
