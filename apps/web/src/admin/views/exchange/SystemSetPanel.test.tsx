// @vitest-environment jsdom
/**
 * 管理台「导入导出 · 系统集」面板测试（ZIP 单包口径）。
 *
 * 覆盖：
 * - 导出：export API → 逐资产读取同源内容寻址端点 → 共享 `packReleasePackage` → 下载 ZIP；
 *   资产读取失败整体失败且无下载；
 * - 导入：只接受 ZIP，`readReleasePackage` 在本地校验包；非 zip/损坏包/超限包就地报错；
 * - 预演计划展示、冲突整包失败与门禁禁用；no-op 禁用应用；
 * - 预演前先逐个暂存资产、全部成功才发预演（顺序断言）；暂存失败不进入预演；
 * - 非管理员只读。
 *
 * 真实事务、锁与发行链语义由 API/DB 层证明；本层只验证计划展示、门禁、包校验与确认层传参。
 */
import { webcrypto } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  MAX_RELEASE_PACKAGE_BYTES,
  packReleasePackage,
  readReleasePackage,
  type ModelReleaseManifest,
} from "@guiwei/shared";

import { SessionProvider } from "../../../app/providers/SessionProvider";
import { ToastProvider } from "../../../app/providers/ToastProvider";
import { createAppQueryClient } from "../../../data/query/query-client";
import {
  createMemoryDataSource,
  createSessionFixture,
  type FixtureRole,
} from "../../../data/datasource/memory-datasource";
import { DataSourceProvider } from "../../../data/datasource/context";
import SystemSetPanel from "./SystemSetPanel";
import {
  DIGEST_C,
  makeLibraryHealth,
  makeLibraryState,
  makeReleasePlan,
} from "../../../features/model-library/test-fixtures";

const READ_OK = <T,>(data: T) => ({ data, etag: null, notModified: false as const });
const WRITE_OK = <T,>(data: T) => ({ data, etag: null, replayed: false });

/** 导出/导入夹具资产的原始文本与字节。 */
const IR_TEXT = '{"format":"guiwei.clay.scene","version":2}';
const PREVIEW_TEXT = "fake-webp-bytes";
const IR_BYTES = new TextEncoder().encode(IR_TEXT);
const PREVIEW_BYTES = new TextEncoder().encode(PREVIEW_TEXT);

/** 浏览器下载的 Blob 与链接（供导出断言）。 */
const downloadedBlobs: Blob[] = [];
const clickedDownloads: string[] = [];

const urlWithObjectUrl = URL as unknown as {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
};

beforeEach(() => {
  // jsdom 不实现 Web Crypto 摘要；共享 ZIP 编解码与测试夹具摘要都依赖全局 crypto。
  vi.stubGlobal("crypto", webcrypto);
  downloadedBlobs.length = 0;
  clickedDownloads.length = 0;
  urlWithObjectUrl.createObjectURL = vi.fn((blob: Blob) => {
    downloadedBlobs.push(blob);
    return "blob:system-library-package";
  });
  urlWithObjectUrl.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clickedDownloads.push(this.download);
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  delete urlWithObjectUrl.createObjectURL;
  delete urlWithObjectUrl.revokeObjectURL;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 构造 `sha256:` 摘要（64 位小写十六进制）。 */
async function digestOf(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  return `sha256:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** 合法发行物夹具（1 个模型、2 个资产；shape 与 CLI/API 发行物一致）。 */
async function makeManifest(): Promise<ModelReleaseManifest> {
  const irDigest = await digestOf(IR_BYTES);
  const previewDigest = await digestOf(PREVIEW_BYTES);
  return {
    formatVersion: 1,
    runtimeProfile: "clay-kit/3",
    exportedAt: "2026-12-12T00:00:00.000Z",
    models: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        metadata: {
          name: "测试模型",
          description: null,
          category: "storage",
          tags: ["test"],
          coverAssetDigest: previewDigest,
        },
        publishedAt: "2026-12-11T00:00:00.000Z",
        currentRevision: {
          contentDigest: `sha256:${"a".repeat(64)}`,
          runtimeProfile: "clay-kit/3",
          irAssetDigest: irDigest,
          assets: [
            {
              digest: irDigest,
              role: "ir",
              ordinal: 0,
              sizeBytes: IR_BYTES.byteLength,
              mime: "application/json",
            },
            {
              digest: previewDigest,
              role: "preview_hero",
              ordinal: 0,
              sizeBytes: PREVIEW_BYTES.byteLength,
              mime: "image/webp",
            },
          ],
          versionVector: { ir: "2" },
          measurements: { sizeCm: [9, 9, 10] },
          evaluation: { ruleVersion: "clay-rubric/6" },
        },
      },
    ],
    assets: [
      { digest: irDigest, sizeBytes: IR_BYTES.byteLength, mime: "application/json" },
      { digest: previewDigest, sizeBytes: PREVIEW_BYTES.byteLength, mime: "image/webp" },
    ],
    manifestDigest: `sha256:${"b".repeat(64)}`,
  };
}

/** 摘要（64hex）→ 资产字节。 */
function bytesByHex(manifest: ModelReleaseManifest): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  for (const asset of manifest.assets) {
    map.set(
      asset.digest.slice("sha256:".length),
      asset.digest === manifest.models[0]?.currentRevision.irAssetDigest ? IR_BYTES : PREVIEW_BYTES,
    );
  }
  return map;
}

/** 用共享编解码生成导入用 ZIP 包。 */
async function makeZip(manifest: ModelReleaseManifest): Promise<Uint8Array> {
  const assets = new Map<string, Uint8Array>();
  for (const [hex, bytes] of bytesByHex(manifest)) {
    assets.set(`sha256:${hex}`, bytes);
  }
  return packReleasePackage(manifest, assets);
}

/** 构造 `.zip` 文件（浏览器 File 输入）。 */
function zipFile(bytes: Uint8Array, name = "system-library-bbbbbbbb.zip"): File {
  return new File([bytes as unknown as BlobPart], name, { type: "application/zip" });
}

/** 渲染系统集面板；角色用于权限分支，overrides 覆盖 modelLibrary 端口方法。 */
function renderPanel(overrides: Record<string, unknown> = {}, role: FixtureRole = "owner") {
  const dataSource = createMemoryDataSource({
    modelLibrary: {
      getLibraryState: async () => READ_OK(makeLibraryState()),
      getLibraryHealth: async () => READ_OK(makeLibraryHealth()),
      uploadReleasePackage: async (bytes: Blob) => {
        const pkg = await readReleasePackage(new Uint8Array(await bytes.arrayBuffer()));
        return WRITE_OK({
          manifest: pkg.manifest,
          manifestDigest: pkg.manifest.manifestDigest,
          stagedAssets: pkg.manifest.assets.length,
        });
      },
      ...overrides,
    } as never,
  });
  const queryClient = createAppQueryClient({
    persistence: false,
    overrides: { defaultOptions: { queries: { retry: false } } },
  });
  const app = document.createElement("div");
  app.className = "app";
  document.body.appendChild(app);
  render(
    <QueryClientProvider client={queryClient}>
      <DataSourceProvider dataSource={dataSource}>
        <SessionProvider source={{ load: async () => createSessionFixture(role) }}>
          <ToastProvider>
            <SystemSetPanel />
          </ToastProvider>
        </SessionProvider>
      </DataSourceProvider>
    </QueryClientProvider>,
  );
}

/** 选择 ZIP 文件并等待浏览器校验完成。 */
async function selectPackage(file: File) {
  fireEvent.change(await screen.findByTestId("admin-system-set-package-file"), {
    target: { files: [file] },
  });
}

/** 读取步骤条单项。 */
function stepItems(): HTMLLIElement[] {
  return [...screen.getByTestId("admin-system-set-steps").querySelectorAll("li")];
}

/** 选择合法 ZIP → 点击预演 → 等待预演计划。 */
async function previewZip(manifest: ModelReleaseManifest) {
  await selectPackage(zipFile(await makeZip(manifest)));
  await screen.findByTestId("admin-system-set-package");
  fireEvent.click(screen.getByTestId("admin-system-set-preview"));
  return screen.findByTestId("admin-system-set-plan");
}

describe("系统集 ZIP 导出", () => {
  it("export API + 逐资产读取 + packReleasePackage 生成可回读 ZIP 并下载", async () => {
    const manifest = await makeManifest();
    const bytes = bytesByHex(manifest);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const hex = String(input).split("/").pop() ?? "";
      const content = bytes.get(hex);
      return (
        content === undefined
          ? ({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response)
          : ({
              ok: true,
              status: 200,
              arrayBuffer: async () => content.buffer.slice(0),
            } as unknown as Response)
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel({ exportRelease: async () => WRITE_OK({ manifest, manifestDigest: manifest.manifestDigest }) });

    fireEvent.click(await screen.findByTestId("admin-system-set-export-run"));
    const result = await screen.findByTestId("admin-system-set-export-result");
    expect(result.textContent).toContain("模型 1 个");
    expect(result.textContent).toContain("资产 2 个");
    expect(result.textContent).toContain("ZIP");

    // 每个资产都按内容寻址端点、带同源 Cookie 会话读取。
    expect(fetchMock).toHaveBeenCalledTimes(manifest.assets.length);
    for (const asset of manifest.assets) {
      const hex = asset.digest.slice("sha256:".length);
      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith(`/model-assets/${hex}`));
      expect(call).toBeDefined();
      expect(call?.[1]).toEqual(expect.objectContaining({ credentials: "same-origin" }));
    }

    // 下载的 ZIP 能被共享读取器回读：清单、资产字节与命名一致。
    const blob = downloadedBlobs[0];
    expect(blob).toBeDefined();
    const zipBytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    expect([...zipBytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    const parsed = await readReleasePackage(zipBytes);
    expect(parsed.manifest.manifestDigest).toBe(manifest.manifestDigest);
    expect(new TextDecoder().decode(parsed.assets.get(manifest.assets[0]?.digest ?? "") ?? new Uint8Array())).toBe(IR_TEXT);
    expect(clickedDownloads).toContain("system-library-bbbbbbbb.zip");
  });

  it("任一资产读取失败时整体失败，不生成/下载 ZIP", async () => {
    const manifest = await makeManifest();
    const bytes = bytesByHex(manifest);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const hex = String(input).split("/").pop() ?? "";
      if (hex === manifest.assets[1]?.digest.slice("sha256:".length)) {
        return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) } as unknown as Response;
      }
      const content = bytes.get(hex);
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => content?.buffer.slice(0) ?? new ArrayBuffer(0),
      } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    renderPanel({ exportRelease: async () => WRITE_OK({ manifest, manifestDigest: manifest.manifestDigest }) });

    fireEvent.click(await screen.findByTestId("admin-system-set-export-run"));
    const error = await screen.findByTestId("admin-system-set-export-error");
    expect(error.textContent).toContain("读取资产");
    expect(error.textContent).toContain("未生成 ZIP 文件");
    expect(screen.queryByTestId("admin-system-set-export-result")).toBeNull();
    expect(urlWithObjectUrl.createObjectURL).not.toHaveBeenCalled();
  });
});

describe("系统集 ZIP 导入", () => {
  it("只接受 ZIP：非 zip 就地报错且不预演；损坏包报可读原因", async () => {
    const previewReleaseImport = vi.fn();
    renderPanel({ previewReleaseImport });

    await selectPackage(new File(["not a zip"], "notes.txt", { type: "text/plain" }));
    expect(await screen.findByTestId("admin-system-set-error")).toBeTruthy();
    expect(screen.getByText("请选择系统集导出得到的 .zip 发行物包。")).toBeTruthy();
    expect(previewReleaseImport).not.toHaveBeenCalled();

    await selectPackage(new File(["definitely not a zip"], "broken.zip", { type: "application/zip" }));
    expect(await screen.findByText(/发行物包校验失败/)).toBeTruthy();
    expect(screen.getByText(/不是可解析的 ZIP 包/)).toBeTruthy();
    expect(screen.queryByTestId("admin-system-set-package")).toBeNull();
    expect(previewReleaseImport).not.toHaveBeenCalled();
  });

  it("包超过体积上限时就地拒绝，不读取内容也不预演", async () => {
    const previewReleaseImport = vi.fn();
    renderPanel({ previewReleaseImport });

    const oversized = zipFile(new Uint8Array([1]), "huge.zip");
    Object.defineProperty(oversized, "size", {
      configurable: true,
      value: MAX_RELEASE_PACKAGE_BYTES + 1,
    });
    await selectPackage(oversized);

    expect(await screen.findByText("发行物包超过 2 GiB 上限，请分环境导出。")).toBeTruthy();
    expect(previewReleaseImport).not.toHaveBeenCalled();
  });

  it("选择合法 ZIP 后展示包内模型/资产/摘要，并进入预演步骤", async () => {
    const manifest = await makeManifest();
    renderPanel();
    await selectPackage(zipFile(await makeZip(manifest)));

    const packageFacts = await screen.findByTestId("admin-system-set-package");
    expect(packageFacts.textContent).toContain("模型 1 个");
    expect(packageFacts.textContent).toContain("资产 2 个");
    expect(packageFacts.textContent).toContain("包校验通过");
    expect(stepItems()[1]?.getAttribute("data-active")).toBe("1");
    const preview = screen.getByTestId("admin-system-set-preview");
    expect(preview.hasAttribute("disabled")).toBe(false);
  });

  it("预演展示移除引用与冲突，冲突非空时禁用应用", async () => {
    const manifest = await makeManifest();
    renderPanel({
      previewReleaseImport: async () => WRITE_OK(makeReleasePlan()),
    });
    const plan = await previewZip(manifest);

    expect(plan.textContent).toContain("将硬删除目标独有系统模型：");
    expect(plan.textContent).toContain("旧模型（绑定 2 件）");
    expect(plan.textContent).toContain("冲突非空：整包不会应用。逐项原因：");
    expect(plan.textContent).toContain("bound_model_removal：模型仍被物品绑定，不能删除");
    expect(screen.getByTestId("admin-system-set-apply").hasAttribute("disabled")).toBe(true);
    expect(stepItems()[1]?.getAttribute("data-done")).toBe("1");
    expect(stepItems()[2]?.getAttribute("data-active")).toBe("1");
  });

  it("整包上传一次后预演，确认时仅按计划摘要应用", async () => {
    const manifest = await makeManifest();
    const order: string[] = [];
    const uploadReleasePackage = vi.fn(async (bytes: Blob) => {
      order.push("upload");
      const pkg = await readReleasePackage(new Uint8Array(await bytes.arrayBuffer()));
      return WRITE_OK({
        manifest: pkg.manifest,
        manifestDigest: pkg.manifest.manifestDigest,
        stagedAssets: pkg.manifest.assets.length,
      });
    });
    const previewReleaseImport = vi.fn(async () => {
      order.push("preview");
      return WRITE_OK(makeReleasePlan({ conflicts: [], remove: [], planDigest: DIGEST_C }));
    });
    const applyReleaseImport = vi.fn(
      async (_input: { manifest: ModelReleaseManifest; planDigest: string }) => {
        order.push("apply");
        return WRITE_OK({ applied: true, manifestDigest: manifest.manifestDigest });
      },
    );
    renderPanel({ uploadReleasePackage, previewReleaseImport, applyReleaseImport });

    await previewZip(manifest);
    fireEvent.click(screen.getByTestId("admin-system-set-apply"));
    expect(await screen.findByText("应用系统集发行物？")).toBeTruthy();
    expect(screen.getByTestId("admin-system-set-staging-note").textContent).toContain(
      "资产已在上传阶段暂存",
    );
    fireEvent.click(screen.getByTestId("admin-system-set-apply-confirm-confirm"));

    await screen.findByText("系统集发行物已应用");
    expect(uploadReleasePackage).toHaveBeenCalledTimes(1);
    expect(previewReleaseImport).toHaveBeenCalledTimes(1);
    expect(applyReleaseImport).toHaveBeenCalledTimes(1);
    // 顺序：一次整包上传（含资产暂存）→ 预演 → apply。
    expect(order).toEqual(["upload", "preview", "apply"]);
    // 上传体就是原始 ZIP（PK 签名）。
    const uploaded = uploadReleasePackage.mock.calls[0]?.[0] as Blob;
    const uploadedBytes = new Uint8Array(await uploaded.arrayBuffer());
    expect(uploadedBytes[0]).toBe(0x50);
    expect(uploadedBytes[1]).toBe(0x4b);
    expect(applyReleaseImport.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({ planDigest: DIGEST_C, manifest }),
    );
    expect(stepItems()[3]?.getAttribute("data-active")).toBe("1");
  });

  it("上传阶段显示进度，上传成功后才发出预演", async () => {
    const manifest = await makeManifest();
    let release: ((value: unknown) => void) | null = null;
    const uploadReleasePackage = vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const previewReleaseImport = vi.fn(async () =>
      WRITE_OK(makeReleasePlan({ conflicts: [], remove: [], planDigest: DIGEST_C })),
    );
    renderPanel({ uploadReleasePackage, previewReleaseImport });

    await selectPackage(zipFile(await makeZip(manifest)));
    await screen.findByTestId("admin-system-set-package");
    fireEvent.click(screen.getByTestId("admin-system-set-preview"));

    const progress = await screen.findByTestId("admin-system-set-staging");
    expect(progress.textContent).toContain("正在上传发行包");
    expect(previewReleaseImport).not.toHaveBeenCalled();

    await act(async () => {
      release?.(
        WRITE_OK({
          manifest,
          manifestDigest: manifest.manifestDigest,
          stagedAssets: manifest.assets.length,
        }),
      );
    });
    expect(await screen.findByTestId("admin-system-set-plan")).toBeTruthy();
    expect(previewReleaseImport).toHaveBeenCalledTimes(1);
  });

  it("整包上传失败时不预演、不应用，重试可成功", async () => {
    const manifest = await makeManifest();
    let uploadCalls = 0;
    const uploadReleasePackage = vi.fn(async () => {
      uploadCalls += 1;
      if (uploadCalls === 1) throw new Error("upload failed");
      return WRITE_OK({
        manifest,
        manifestDigest: manifest.manifestDigest,
        stagedAssets: manifest.assets.length,
      });
    });
    const previewReleaseImport = vi.fn(async () =>
      WRITE_OK(makeReleasePlan({ conflicts: [], remove: [], planDigest: DIGEST_C })),
    );
    const applyReleaseImport = vi.fn();
    renderPanel({ uploadReleasePackage, previewReleaseImport, applyReleaseImport });

    await previewZip(manifest).catch(() => null);
    expect(await screen.findByText(/发行物整包上传失败，未进入预演/)).toBeTruthy();
    expect(previewReleaseImport).not.toHaveBeenCalled();
    expect(screen.queryByTestId("admin-system-set-plan")).toBeNull();
    expect(screen.getByTestId("admin-system-set-apply").hasAttribute("disabled")).toBe(true);

    // 上传与资产暂存幂等：再次点击预演会重新上传并进入预演。
    fireEvent.click(screen.getByTestId("admin-system-set-preview"));
    expect(await screen.findByTestId("admin-system-set-plan")).toBeTruthy();
    expect(previewReleaseImport).toHaveBeenCalledTimes(1);
  });

  it("no-op 计划禁用应用并说明无需写入", async () => {
    const manifest = await makeManifest();
    renderPanel({
      previewReleaseImport: async () =>
        WRITE_OK(makeReleasePlan({ action: "noop", conflicts: [], remove: [], planDigest: DIGEST_C })),
    });
    await previewZip(manifest);

    expect(screen.getByTestId("admin-system-set-apply").hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("目标状态与发行物一致，应用是 no-op。")).toBeTruthy();
  });

  it("非管理员只看到权限说明，不渲染环境级操作", async () => {
    renderPanel({}, "editor");

    expect(await screen.findByText("需要管理员权限")).toBeTruthy();
    expect(screen.queryByTestId("admin-system-set-export")).toBeNull();
    expect(screen.queryByTestId("admin-system-set-import")).toBeNull();
  });
});
