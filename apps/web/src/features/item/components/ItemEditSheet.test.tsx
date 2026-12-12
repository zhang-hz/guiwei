import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { ItemEditForm } from "./ItemEditSheet";
import type { ItemConflictView } from "../edit-command";

const conflict: ItemConflictView = {
  title: "家人刚修改过",
  detail: "这件物品已更新到版本 9。重新加载会丢弃你的修改；保留我的修改会以最新版本重放一次。",
  changedFields: ["名称", "描述"],
  replayAllowed: true,
};

function renderForm(overrides: Partial<Parameters<typeof ItemEditForm>[0]> = {}) {
  return renderToStaticMarkup(
    <ItemEditForm
      name="保温杯"
      description="放在上层"
      canWrite
      online
      busy={false}
      error={null}
      conflict={null}
      onNameChange={vi.fn()}
      onDescriptionChange={vi.fn()}
      onSave={vi.fn()}
      onReload={vi.fn()}
      onReplay={vi.fn()}
      onDismissConflict={vi.fn()}
      {...overrides}
    />,
  );
}

describe("物品编辑表单", () => {
  it("回填名称与描述并提供保存动作", () => {
    const html = renderForm();

    expect(html).toContain('data-testid="item-edit-name"');
    expect(html).toContain('value="保温杯"');
    expect(html).toContain('data-testid="item-edit-description"');
    expect(html).toContain('data-testid="item-edit-save"');
    expect(html).toContain("保存修改");
    expect(html).not.toContain('data-testid="item-edit-conflict"');
  });

  it("409 冲突时给出「重新加载 / 保留我的修改」两个动作", () => {
    const html = renderForm({ conflict });

    expect(html).toContain('data-testid="item-edit-conflict"');
    expect(html).toContain("家人刚修改过");
    expect(html).toContain('data-testid="item-edit-conflict-detail"');
    expect(html).toContain("版本 9");
    expect(html).toContain('data-testid="item-edit-conflict-fields"');
    expect(html).toContain("名称、描述");
    expect(html).toContain('data-testid="item-edit-conflict-reload"');
    expect(html).toContain('data-testid="item-edit-conflict-replay"');
    expect(html).toContain("重新加载");
    expect(html).toContain("保留我的修改");
  });

  it("重放后再次冲突只保留重新加载，不再提供重放", () => {
    const html = renderForm({
      conflict: {
        ...conflict,
        detail: "这件物品又被更新到版本 10。保留我的修改只重放一次，请重新加载最新内容后再修改。",
        replayAllowed: false,
      },
    });

    expect(html).toContain('data-testid="item-edit-conflict-reload-only"');
    expect(html).toContain("只重放一次");
    expect(html).toContain('data-testid="item-edit-conflict-reload"');
    expect(html).not.toContain('data-testid="item-edit-conflict-replay"');
  });

  it("保存中禁用重放与保存按钮", () => {
    const html = renderForm({ conflict, busy: true });
    expect(html).toContain("保存中…");
    expect(html.match(/disabled=""/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("只读/离线时保存禁用并给出原因", () => {
    expect(renderForm({ canWrite: false })).toContain("只读成员");
    expect(renderForm({ online: false })).toContain("当前离线");
  });

  it("保存失败展示可读错误", () => {
    const html = renderForm({ error: "网络连接失败，填写内容已保留，可以再次保存。" });
    expect(html).toContain('data-testid="item-edit-error"');
    expect(html).toContain("网络连接失败");
  });
});
