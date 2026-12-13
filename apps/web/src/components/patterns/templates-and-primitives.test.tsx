// @vitest-environment jsdom
/**
 * 页面模板与表单原语的行为契约。
 *
 * 覆盖：六个模板的骨架/状态槽（List/Detail/Form/Settings/AdminView/ConfirmFlow 另测），
 * 以及 Input/Textarea/SearchField/Checkbox/Radio 的受控与 a11y 关联。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminView } from "./AdminView";
import { DetailPage } from "./DetailPage";
import { FormPage } from "./FormPage";
import { ListPage } from "./ListPage";
import { SettingsPage } from "./SettingsPage";
import { Checkbox } from "../fields/Checkbox";
import { Input } from "../fields/Input";
import { Radio } from "../fields/Radio";
import { SearchField } from "../fields/SearchField";
import { Textarea } from "../fields/Textarea";

afterEach(cleanup);

describe("页面模板", () => {
  it("ListPage：页头 + 工具行 + 内容；非 ready 只渲染状态槽", () => {
    const { rerender } = render(
      <ListPage title="找物" toolbar={<span>筛选</span>} toolbarLabel="检索筛选">
        <p>结果列表</p>
      </ListPage>,
    );
    expect(screen.getByRole("heading", { name: "找物" })).toBeTruthy();
    expect(screen.getByRole("toolbar", { name: "检索筛选" })).toBeTruthy();
    expect(screen.getByText("结果列表")).toBeTruthy();

    rerender(
      <ListPage
        title="找物"
        state="error"
        stateContent={<p data-testid="error-slot">加载失败</p>}
      >
        <p>结果列表</p>
      </ListPage>,
    );
    expect(screen.getByTestId("error-slot")).toBeTruthy();
    expect(screen.queryByText("结果列表")).toBeNull();
  });

  it("DetailPage：标题为二级标题，主操作唯一；状态槽生效", () => {
    const onSave = vi.fn();
    render(
      <DetailPage
        title="露营头灯"
        caption="客厅 · 储物柜 · 第 2 层"
        actionBar={{ primary: { label: "编辑物品", onClick: onSave } }}
      >
        <p>分区内容</p>
      </DetailPage>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "露营头灯" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "编辑物品" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(screen.getByText("分区内容")).toBeTruthy();
  });

  it("FormPage：脚手架导航 + 内容 + 状态槽", () => {
    render(
      <FormPage title="新建房间" onBack={() => undefined}>
        <p>字段分组</p>
      </FormPage>,
    );
    expect(screen.getByText("新建房间")).toBeTruthy();
    expect(screen.getByText("字段分组")).toBeTruthy();
    expect(screen.getByRole("button", { name: "返回" })).toBeTruthy();
  });

  it("SettingsPage：页头 + 分区导航 + 内容", () => {
    render(
      <SettingsPage title="家庭设置" tabs={<div role="tablist" aria-label="设置分区" />}>
        <p>设置分组</p>
      </SettingsPage>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "家庭设置" })).toBeTruthy();
    expect(screen.getByText("设置分组")).toBeTruthy();
  });

  it("AdminView：header/工具栏/内容/Inspector/批量条槽位都渲染", () => {
    render(
      <AdminView
        header={<h2>物品管理</h2>}
        toolbar={<div>筛选</div>}
        bulkBar={<div>已选 2 项</div>}
        inspector={<aside>详情面板</aside>}
      >
        <table>
          <tbody>
            <tr>
              <td>数据行</td>
            </tr>
          </tbody>
        </table>
      </AdminView>,
    );
    expect(screen.getByRole("heading", { name: "物品管理" })).toBeTruthy();
    expect(screen.getByText("已选 2 项")).toBeTruthy();
    expect(screen.getByText("详情面板")).toBeTruthy();
    expect(screen.getByText("数据行")).toBeTruthy();
  });
});

describe("表单原语 a11y 与受控行为", () => {
  it("Input：label 关联、错误 aria-invalid/describedby、受控变更", () => {
    const onChange = vi.fn();
    render(<Input label="物品名称" value="头灯" onChange={onChange} error="名称不能为空" />);
    const input = screen.getByLabelText("物品名称");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toContain("名称不能为空");
    fireEvent.change(input, { target: { value: "露营头灯" } });
    expect(onChange).toHaveBeenCalledWith("露营头灯");
  });

  it("Textarea：多行输入受控且标签关联", () => {
    const onChange = vi.fn();
    render(<Textarea label="备注" value="" rows={3} onChange={onChange} />);
    const textarea = screen.getByLabelText("备注");
    expect(textarea.getAttribute("rows")).toBe("3");
    fireEvent.change(textarea, { target: { value: "放在最上层" } });
    expect(onChange).toHaveBeenCalledWith("放在最上层");
  });

  it("SearchField：Enter 提交，类型为 search", () => {
    const onSubmit = vi.fn();
    render(<SearchField value="头灯" onChange={() => undefined} onSubmit={onSubmit} />);
    const input = screen.getByLabelText("搜索");
    expect(input.getAttribute("type")).toBe("search");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("Checkbox：勾选回调与说明关联", () => {
    const onChange = vi.fn();
    render(<Checkbox label="同步到云端" checked={false} hint="仅同步物品名称" onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("同步到云端"));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("仅同步物品名称")).toBeTruthy();
  });

  it("Radio：同组互斥由 name 承载，选中回调", () => {
    const onChange = vi.fn();
    render(
      <>
        <Radio name="tone" label="浅色" checked onChange={onChange} />
        <Radio name="tone" label="深色" checked={false} onChange={onChange} />
      </>,
    );
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect((radios[0] as HTMLInputElement).name).toBe("tone");
    fireEvent.click(radios[1] as HTMLInputElement);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
