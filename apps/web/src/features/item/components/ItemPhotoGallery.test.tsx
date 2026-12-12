// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { ItemPhotoGalleryView, ItemPhotoManagerView, managedPhotos } from "./ItemPhotoGallery";
import { makeItemDTO, makePhoto } from "../test-fixtures";

const photos = managedPhotos([
  makePhoto({ id: "photo-1", fileId: "file-1", sortOrder: 0, isPrimary: true }),
  makePhoto({
    id: "photo-2",
    fileId: "file-2",
    sortOrder: 1,
    isPrimary: false,
    url: "https://example.test/photo-2.jpg",
    thumbUrl: "https://example.test/photo-2-thumb.jpg",
  }),
]);

function renderGallery(overrides: Partial<Parameters<typeof ItemPhotoGalleryView>[0]> = {}) {
  return renderToStaticMarkup(
    <ItemPhotoGalleryView
      photos={photos}
      name="保温杯"
      canWrite
      online
      busy={false}
      error={null}
      addBlockedReason={null}
      onAddFile={vi.fn()}
      onSetPrimary={vi.fn()}
      onRemove={vi.fn()}
      {...overrides}
    />,
  );
}

/** 挂载可交互图集（Sheet 需要 `.app` 作为 portal 目标）。 */
function mountGallery(overrides: Partial<Parameters<typeof ItemPhotoGalleryView>[0]> = {}) {
  const onAddFile = vi.fn();
  const onSetPrimary = vi.fn();
  const onRemove = vi.fn();
  const view = render(
    <ItemPhotoGalleryView
      photos={photos}
      name="保温杯"
      canWrite
      online
      busy={false}
      error={null}
      addBlockedReason={null}
      onAddFile={onAddFile}
      onSetPrimary={onSetPrimary}
      onRemove={onRemove}
      {...overrides}
    />,
  );
  return { ...view, onAddFile, onSetPrimary, onRemove };
}

async function openManageSheet() {
  fireEvent.click(screen.getByTestId("item-photo-manage"));
  return screen.findByTestId("item-photo-manage-sheet");
}

beforeEach(() => {
  document.body.innerHTML = '<div class="app"></div>';
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("物品详情照片图集", () => {
  it("默认只展示主图、缩略条与管理入口，不摆出三个编辑动作", () => {
    const html = renderGallery();

    expect(html).toContain('data-testid="item-photo-gallery"');
    expect(html).toContain('data-testid="item-photo-hero"');
    expect(html).toContain('data-testid="item-photo-strip"');
    expect(html).toContain('data-testid="item-photo-thumb-photo-1"');
    expect(html).toContain('data-testid="item-photo-thumb-photo-2"');
    expect(html).toContain('data-testid="item-photo-count"');
    expect(html).toContain("2 / 10 张");
    expect(html).toContain("主图");
    expect(html).toContain('data-testid="item-photo-manage"');
    expect(html).toContain('aria-label="管理照片"');
    // 折叠：默认界面不出现设为主图/删除/重拍，Sheet 未打开时也不渲染其内容。
    expect(html).not.toContain('data-testid="item-photo-set-primary"');
    expect(html).not.toContain('data-testid="item-photo-remove"');
    expect(html).not.toContain('data-testid="item-photo-retake"');
    expect(html).not.toContain('data-testid="item-photo-manage-sheet"');
  });

  it("没有照片时展示占位与添加照片入口", () => {
    const html = renderGallery({ photos: [] });

    expect(html).toContain('data-testid="item-photo-empty"');
    expect(html).toContain('data-testid="item-photo-add"');
    expect(html).toContain("还没有照片");
    expect(html).toContain('data-testid="item-photo-gallery"');
    expect(html).not.toContain('data-testid="item-photo-manage"');
  });

  it("上传/保存失败展示可读错误", () => {
    const html = renderGallery({ error: "照片上传没有完成，请重试。" });
    expect(html).toContain('data-testid="item-photo-error"');
    expect(html).toContain("照片上传没有完成");
  });

  it("无照片且只读时添加入口禁用并说明原因", () => {
    const html = renderGallery({
      photos: [],
      canWrite: false,
      addBlockedReason: "你是只读成员，不能修改照片",
    });

    expect(html).toContain('data-testid="item-photo-add"');
    expect((html.match(/data-testid="item-photo-add"[^>]*/)?.[0] ?? "")).toContain("disabled");
    expect(html).toContain('data-testid="item-photo-add-reason"');
    expect(html).toContain("只读成员");
  });
});

describe("照片管理 Sheet", () => {
  it("点击半透明小按钮打开 Sheet，选图后设主图/删除可用", async () => {
    const { onSetPrimary, onRemove } = mountGallery();
    await openManageSheet();

    expect(screen.getByTestId("item-photo-set-primary")).toBeTruthy();
    expect(screen.getByTestId("item-photo-retake")).toBeTruthy();
    expect(screen.getByTestId("item-photo-remove")).toBeTruthy();
    expect(screen.getByTestId("item-photo-add-thumb")).toBeTruthy();

    // Sheet 内先选第二张，再设为主图。
    fireEvent.click(screen.getByTestId("item-photo-sheet-thumb-photo-2"));
    fireEvent.click(screen.getByTestId("item-photo-set-primary"));
    expect(onSetPrimary).toHaveBeenCalledWith(expect.objectContaining({ id: "photo-2" }));

    // 删除先出现行内二次确认；取消不删除。
    fireEvent.click(screen.getByTestId("item-photo-remove"));
    expect(screen.getByTestId("item-photo-remove-confirm").textContent).toContain("删除这张照片");
    fireEvent.click(screen.getByTestId("item-photo-remove-cancel"));
    expect(screen.queryByTestId("item-photo-remove-confirm")).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();

    // 再次删除并确认才真正提交。
    fireEvent.click(screen.getByTestId("item-photo-remove"));
    fireEvent.click(screen.getByTestId("item-photo-remove-confirm-button"));
    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: "photo-2" }));
  });

  it("主图长按 500ms 打开同一个 Sheet，随后的 click 不再触发放大", async () => {
    mountGallery();
    const hero = screen.getByTestId("item-photo-hero");

    fireEvent.pointerDown(hero, { pointerType: "touch", button: 0, clientX: 10, clientY: 10 });
    await screen.findByTestId("item-photo-manage-sheet", {}, { timeout: 3000 });
    fireEvent.pointerUp(hero);
    fireEvent.click(hero);

    expect(screen.queryByTestId("item-photo-zoom")).toBeNull();
  });

  it("长按后移动超过容差视为滚动，不打开 Sheet", async () => {
    mountGallery();
    const hero = screen.getByTestId("item-photo-hero");

    fireEvent.pointerDown(hero, { pointerType: "touch", button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(hero, { clientX: 80, clientY: 10 });
    await new Promise((resolve) => setTimeout(resolve, 650));
    expect(screen.queryByTestId("item-photo-manage-sheet")).toBeNull();
  });

  it("点击主图只放大查看，放大层不出现编辑动作", () => {
    mountGallery();
    fireEvent.click(screen.getByTestId("item-photo-hero"));

    expect(screen.getByTestId("item-photo-zoom")).toBeTruthy();
    expect(screen.queryByTestId("item-photo-set-primary")).toBeNull();
    expect(screen.queryByTestId("item-photo-remove")).toBeNull();

    fireEvent.click(screen.getByTestId("item-photo-zoom-close"));
    expect(screen.queryByTestId("item-photo-zoom")).toBeNull();
  });

  it("只读成员可在 Sheet 内查看原因，动作禁用", async () => {
    mountGallery({
      canWrite: false,
      addBlockedReason: "你是只读成员，不能修改照片",
    });
    await openManageSheet();

    expect(screen.getByTestId("item-photo-reason").textContent).toContain("只读成员");
    expect((screen.getByTestId("item-photo-remove") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("item-photo-add-thumb") as HTMLButtonElement).disabled).toBe(true);
  });

  it("达到上限时 Sheet 内不提供添加入口并提示上限", async () => {
    const full = managedPhotos(
      Array.from({ length: 10 }, (_, index) =>
        makePhoto({ id: `photo-${index}`, fileId: `file-${index}`, sortOrder: index, isPrimary: index === 0 }),
      ),
    );
    mountGallery({ photos: full, addBlockedReason: "每个物品最多 10 张照片，删除后再添加" });
    await openManageSheet();

    expect(screen.queryByTestId("item-photo-add-thumb")).toBeNull();
    expect(screen.getByTestId("item-photo-limit").textContent).toContain("最多 10 张");
  });
});

function renderManager(overrides: Partial<Parameters<typeof ItemPhotoManagerView>[0]> = {}) {
  return renderToStaticMarkup(
    <ItemPhotoManagerView
      photos={photos}
      busy={false}
      uploading={null}
      error={null}
      canWrite
      online
      onAddFiles={vi.fn()}
      onSetPrimary={vi.fn()}
      onRemove={vi.fn()}
      onMove={vi.fn()}
      {...overrides}
    />,
  );
}

describe("添加/编辑表单照片管理", () => {
  it("提供新增、删除、排序与设主图入口", () => {
    const html = renderManager();

    expect(html).toContain('data-testid="add-photo-manager"');
    expect(html).toContain('data-testid="add-photo-add"');
    expect(html).toContain('data-testid="add-photo-tile-photo-1"');
    expect(html).toContain('data-testid="add-photo-primary-photo-2"');
    expect(html).toContain('data-testid="add-photo-up-photo-2"');
    expect(html).toContain('data-testid="add-photo-down-photo-1"');
    expect(html).toContain('data-testid="add-photo-remove-photo-1"');
    expect(html).toContain("2 / 10 张");
  });

  it("第一张不能前移、最后一张不能后移", () => {
    const html = renderManager();
    const firstUp = html.match(/data-testid="add-photo-up-photo-1"[^>]*/)?.[0] ?? "";
    const lastDown = html.match(/data-testid="add-photo-down-photo-2"[^>]*/)?.[0] ?? "";

    expect(firstUp).toContain("disabled");
    expect(lastDown).toContain("disabled");
  });

  it("只读与离线时新增入口禁用并解释", () => {
    const html = renderManager({ canWrite: false });

    expect(html).toContain('data-testid="add-photo-add-reason"');
    expect(html).toContain("只读成员");
  });

  it("上传中展示进度百分比", () => {
    const html = renderManager({ uploading: 42, busy: true });
    expect(html).toContain('data-testid="add-photo-uploading"');
    expect(html).toContain("42%");
  });

  it("照片管理使用物品照片顺序（主图在前）", () => {
    const gallery = managedPhotos([
      makePhoto({ id: "late", fileId: "late-file", sortOrder: 3, isPrimary: false }),
      makePhoto({ id: "primary", fileId: "primary-file", sortOrder: 2, isPrimary: true }),
    ]);
    expect(gallery.map((photo) => photo.id)).toEqual(["primary", "late"]);
    expect(makeItemDTO().photos.length).toBe(1);
  });
});
