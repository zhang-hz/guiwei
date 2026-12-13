import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { ItemContextMenu } from "./ItemContextMenu";

function renderMenu(overrides: Partial<Parameters<typeof ItemContextMenu>[0]> = {}) {
  return renderToStaticMarkup(
    <ItemContextMenu
      open
      position={{ x: 120, y: 240 }}
      itemName="保温杯"
      canWrite
      online
      deleted={false}
      isFavorite={false}
      hasScene
      onAction={vi.fn()}
      onConfirmDelete={vi.fn()}
      onCancelDelete={vi.fn()}
      onClose={vi.fn()}
      {...overrides}
    />,
  );
}

describe("物品上下文菜单", () => {
  it("长按/右键菜单包含编辑、移动、待归位、收藏、3D 与删除", () => {
    const html = renderMenu();

    expect(html).toContain('data-testid="item-context-menu"');
    expect(html).toContain('role="menu"');
    expect(html).toContain("保温杯");
    expect(html).toContain('data-testid="item-menu-edit"');
    expect(html).toContain('data-testid="item-menu-move"');
    expect(html).toContain('data-testid="item-menu-inbox"');
    expect(html).toContain('data-testid="item-menu-favorite"');
    expect(html).toContain('data-testid="item-menu-view3d"');
    expect(html).toContain('data-testid="item-menu-delete"');
    expect(html).toContain('data-testid="item-menu-cancel"');
    expect(html).toContain("标记待归位");
    expect(html).toContain("移入回收站");
    expect(html).toContain("在 3D 中查看");
  });

  it("菜单定位到长按/右键坐标", () => {
    const html = renderMenu({ position: { x: 88, y: 320 } });
    expect(html).toContain("left:88px");
    expect(html).toContain("top:320px");
  });

  it("只读成员入口保留但禁用并说明原因，收藏仍可用", () => {
    const html = renderMenu({ canWrite: false });

    expect(html).toContain("只读成员");
    // 编辑/移动/待归位/删除禁用；收藏与 3D 查看不要求编辑权限。
    expect(html.match(/disabled=""/g)?.length ?? 0).toBe(4);
    expect(html).toContain('data-testid="item-menu-favorite"');
    expect(html).toContain("收藏");
  });

  it("收藏态显示取消收藏，入口不因只读而隐藏", () => {
    const html = renderMenu({ canWrite: false, isFavorite: true });
    expect(html).toContain("取消收藏");
    expect(html).toContain('data-testid="item-menu-favorite"');
  });

  it("离线时说明需要联网", () => {
    const html = renderMenu({ online: false });
    expect(html).toContain("当前离线");
    expect(html).toContain("联网后才能修改收藏");
  });

  it("无柜体位置时 3D 入口禁用并解释", () => {
    const html = renderMenu({ hasScene: false });
    expect(html).toContain('data-testid="item-menu-view3d"');
    expect(html).toContain("还没有柜体位置");
  });

  it("已删除物品提供恢复入口，不再显示移入回收站", () => {
    const html = renderMenu({ deleted: true });
    expect(html).toContain('data-testid="item-menu-restore"');
    expect(html).toContain("从回收站恢复");
    expect(html).not.toContain('data-testid="item-menu-delete"');
    expect(html).toContain("先恢复后再操作");
  });

  it("删除是二次确认，不静默执行", () => {
    const html = renderMenu({ confirmDelete: true });

    expect(html).toContain('data-testid="item-menu-confirm"');
    expect(html).toContain('data-testid="item-menu-delete-confirm"');
    expect(html).toContain('data-testid="item-menu-delete-cancel"');
    expect(html).not.toContain('data-testid="item-menu-edit"');
  });

  it("待归位物品的「移动」改为「归位到…」，重复标记待归位禁用并解释", () => {
    const html = renderMenu({ inbox: true });

    expect(html).toContain("归位到…");
    expect(html).toContain("已经在待归位");
    expect(html).toContain('data-testid="item-menu-inbox"');
  });

  it("关闭时不渲染菜单", () => {
    const html = renderMenu({ open: false });
    expect(html).toBe("");
  });
});
