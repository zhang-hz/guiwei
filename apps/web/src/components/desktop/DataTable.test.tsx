// @vitest-environment jsdom
/**
 * 共享桌面数据表测试：锚点、选择列、行事件、排序头、空态与分页。
 *
 * 断言以 E2E 契约（admin-console §8）为准：行 testid、select、active 标记与排序 aria-sort。
 */
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { DataTable, Pager, type DataTableColumn } from "./DataTable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

interface Row {
  id: string;
  name: string;
  count: number;
}

const ROWS: Row[] = [
  { id: "a1", name: "电池", count: 3 },
  { id: "a2", name: "护照", count: 1 },
];

const COLUMNS: DataTableColumn<Row>[] = [
  { id: "name", header: "名称", render: (row) => row.name },
  { id: "count", header: "数量", align: "right", width: 80, render: (row) => row.count },
];

describe("DataTable", () => {
  it("渲染表头与行锚点", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} rowKey={(row) => row.id} />);

    expect(screen.getByTestId("admin-table")).toBeTruthy();
    expect(screen.getByTestId("admin-table-head")).toBeTruthy();
    expect(screen.getByTestId("admin-row-a1")).toBeTruthy();
    expect(screen.getByTestId("admin-row-a2")).toBeTruthy();
    expect(screen.getByRole("table").getAttribute("aria-rowcount")).toBe("3");
  });

  it("可排序列渲染按钮并回传列 id", () => {
    const onSortChange = vi.fn();
    render(
      <DataTable
        columns={[{ ...COLUMNS[0], sortable: true }, COLUMNS[1]]}
        rows={ROWS}
        rowKey={(row) => row.id}
        sort={{ id: "name", dir: "asc" }}
        onSortChange={onSortChange}
      />,
    );

    const header = screen.getAllByRole("columnheader")[0];
    expect(header.getAttribute("aria-sort")).toBe("ascending");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /名称/u }));
    });
    expect(onSortChange).toHaveBeenCalledWith("name");
  });

  it("选择列回传修饰键并阻止行点击冒泡", () => {
    const onRowClick = vi.fn();
    const onRowToggle = vi.fn();
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        selectable
        selectedIds={new Set(["a1"])}
        onRowClick={onRowClick}
        onRowToggle={onRowToggle}
      />,
    );

    const checkbox = screen.getByTestId("admin-select-a1") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    act(() => {
      fireEvent.click(checkbox);
    });
    expect(onRowToggle).toHaveBeenCalledTimes(1);
    expect(onRowToggle.mock.calls[0][0]).toMatchObject({ id: "a1" });
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("全选与行点击/双击/右键/键盘事件", () => {
    const onToggleAll = vi.fn();
    const onRowClick = vi.fn();
    const onRowOpen = vi.fn();
    const onRowContextMenu = vi.fn();
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        selectable
        allSelected={false}
        onToggleAll={onToggleAll}
        onRowClick={onRowClick}
        onRowOpen={onRowOpen}
        onRowContextMenu={onRowContextMenu}
      />,
    );

    act(() => {
      fireEvent.click(screen.getByTestId("admin-select-all"));
    });
    expect(onToggleAll).toHaveBeenCalledTimes(1);

    const row = screen.getByTestId("admin-row-a2");
    act(() => {
      fireEvent.click(row);
      fireEvent.doubleClick(row);
      fireEvent.contextMenu(row, { clientX: 120, clientY: 80 });
    });
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowOpen).toHaveBeenCalledTimes(1);
    expect(onRowContextMenu).toHaveBeenCalledWith(expect.objectContaining({ id: "a2" }), {
      x: 120,
      y: 80,
    });
  });

  it("双击可区分于行打开（编辑类视图用 onRowDoubleClick）", () => {
    const onRowOpen = vi.fn();
    const onRowDoubleClick = vi.fn();
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        onRowOpen={onRowOpen}
        onRowDoubleClick={onRowDoubleClick}
      />,
    );
    act(() => {
      fireEvent.doubleClick(screen.getByTestId("admin-row-a1"));
    });
    expect(onRowDoubleClick).toHaveBeenCalledTimes(1);
    expect(onRowOpen).not.toHaveBeenCalled();
  });

  it("点击行后焦点交给行：搜索框不再吞掉 J/K 等行快捷键", () => {
    render(
      <div>
        <input data-testid="outside-search" aria-label="搜索" />
        <DataTable columns={COLUMNS} rows={ROWS} rowKey={(row) => row.id} />
      </div>,
    );
    const search = screen.getByTestId("outside-search") as HTMLInputElement;
    search.focus();
    expect(document.activeElement).toBe(search);

    const row = screen.getByTestId("admin-row-a1");
    act(() => {
      fireEvent.click(row);
    });
    expect(document.activeElement).toBe(row);
    // 输入框仍可正常重新获得焦点并输入（不劫持输入行为）。
    search.focus();
    expect(document.activeElement).toBe(search);
  });

  it("活跃行带标记并可键盘打开/勾选", () => {
    const onRowOpen = vi.fn();
    const onRowToggle = vi.fn();
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        selectable
        activeId="a2"
        onRowOpen={onRowOpen}
        onRowToggle={onRowToggle}
      />,
    );

    const activeRow = screen.getByTestId("admin-row-a2");
    expect(activeRow.getAttribute("data-active")).toBe("1");
    expect(screen.getByTestId("admin-row-active").textContent).toBe("a2");
    expect(activeRow.getAttribute("tabindex")).toBe("0");

    act(() => {
      fireEvent.keyDown(activeRow, { key: "Enter" });
      fireEvent.keyDown(activeRow, { key: " " });
    });
    expect(onRowOpen).toHaveBeenCalledTimes(1);
    expect(onRowToggle).toHaveBeenCalledTimes(1);
  });

  it("密度与行锚点前缀按 props 生效", () => {
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        density="compact"
        rowTestIdPrefix="admin-job-row"
      />,
    );

    expect(screen.getByTestId("admin-table").getAttribute("data-density")).toBe("compact");
    expect(screen.getByTestId("admin-job-row-a1")).toBeTruthy();
  });

  it("空列表渲染空态，加载态渲染骨架", () => {
    const { rerender, container } = render(
      <DataTable columns={COLUMNS} rows={[]} rowKey={(row) => row.id} empty={<div>没有物品</div>} />,
    );
    expect(screen.getByTestId("admin-empty").textContent).toContain("没有物品");

    rerender(
      <DataTable columns={COLUMNS} rows={[]} rowKey={(row) => row.id} loading skeletonRows={3} />,
    );
    expect(screen.getByTestId("admin-table").getAttribute("aria-busy")).toBe("true");
    // 骨架行对无障碍树隐藏，用 DOM 查询断言 1 行表头 + 3 行骨架。
    expect(container.querySelectorAll('[role="row"]')).toHaveLength(4);
    expect(screen.queryByTestId("admin-empty")).toBeNull();
  });

  it("footer 插槽渲染在表格内", () => {
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        footer={<span data-testid="table-footer">页脚</span>}
      />,
    );
    expect(screen.getByTestId("table-footer")).toBeTruthy();
  });
});

describe("Pager", () => {
  it("显示已加载/总数并回传翻页", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <Pager total={91} loaded={25} hasMore onPrev={onPrev} onNext={onNext} />,
    );

    expect(screen.getByTestId("admin-pager-info").textContent).toContain("已加载 25 / 共 91");
    act(() => {
      fireEvent.click(screen.getByTestId("admin-pager-next"));
      fireEvent.click(screen.getByTestId("admin-pager-prev"));
    });
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it("没有上一页/下一页时禁用按钮", () => {
    render(<Pager total={5} loaded={5} hasMore={false} />);
    expect((screen.getByTestId("admin-pager-prev") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("admin-pager-next") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("DataTable 列宽策略", () => {
  /** 读取组件注入的网格模板（唯一列宽来源）。 */
  function gridTemplateOf(): string {
    return screen.getByTestId("admin-table").style.getPropertyValue("--adm-table-cols");
  }

  it("主列吃剩余宽度、状态列按内容宽收口 ≤120", () => {
    render(
      <DataTable
        columns={[
          { id: "name", header: "模型", minWidth: 220, render: (row) => row.name },
          {
            id: "status",
            header: "状态",
            sizing: "content",
            maxWidth: 120,
            render: () => "已发布",
          },
          { id: "updated", header: "更新时间", width: 120, align: "right", render: () => "今天" },
        ]}
        rows={ROWS}
        rowKey={(row) => row.id}
      />,
    );

    expect(gridTemplateOf()).toBe("minmax(220px, 1fr) fit-content(120px) 120px");
  });

  it("fill 列显式吃剩余宽度并尊重 minWidth", () => {
    render(
      <DataTable
        columns={[
          { id: "name", header: "名称", sizing: "fill", minWidth: 260, render: (row) => row.name },
          { id: "count", header: "数量", width: 80, render: (row) => row.count },
        ]}
        rows={ROWS}
        rowKey={(row) => row.id}
      />,
    );

    expect(gridTemplateOf()).toBe("minmax(260px, 1fr) 80px");
  });

  it("fixed 列没有 width 时退回 minWidth；缺省列宽行为与既有调用一致", () => {
    render(
      <DataTable
        columns={[
          { id: "code", header: "编号", sizing: "fixed", minWidth: 180, render: (row) => row.id },
          ...COLUMNS,
        ]}
        rows={ROWS}
        rowKey={(row) => row.id}
      />,
    );

    // fixed 用 minWidth；缺省列（无 width/minWidth）仍按既有 minmax(140px,1fr)；80px 为显式宽度。
    expect(gridTemplateOf()).toBe("180px minmax(140px, 1fr) 80px");
  });

  it("选择列固定 36px，不影响列宽策略", () => {
    render(
      <DataTable
        columns={COLUMNS}
        rows={ROWS}
        rowKey={(row) => row.id}
        selectable
      />,
    );

    expect(gridTemplateOf()).toBe("36px minmax(140px, 1fr) 80px");
  });

  it("固定列可用 content + maxWidth 收口（覆盖层与真实列同宽）", () => {
    render(
      <DataTable
        columns={[
          { id: "name", header: "名称", minWidth: 200, render: (row) => row.name },
          {
            id: "actions",
            header: "操作",
            pin: "right",
            sizing: "content",
            maxWidth: 120,
            render: () => "详情",
          },
        ]}
        rows={ROWS}
        rowKey={(row) => row.id}
      />,
    );

    expect(gridTemplateOf()).toContain("120px");
    expect(screen.getByTestId("admin-table").style.getPropertyValue("--adm-table-pin-w")).toBe(
      "120px",
    );
  });
});

describe("DataTable 行标题 tone", () => {
  it("titleTone 由列配置，单元格输出语义属性", () => {
    render(
      <DataTable
        columns={[
          { id: "name", header: "模型", titleTone: "primary", render: (row) => row.name },
          { id: "count", header: "数量", width: 80, render: (row) => row.count },
        ]}
        rows={ROWS}
        rowKey={(row) => row.id}
      />,
    );

    const row = screen.getByTestId("admin-row-a1");
    expect(row.querySelector('[data-col="name"]')?.getAttribute("data-title-tone")).toBe(
      "primary",
    );
    expect(row.querySelector('[data-col="count"]')?.getAttribute("data-title-tone")).toBeNull();
  });

  it("未配置 titleTone 的表格保持普通单元格（不引入额外强调）", () => {
    render(<DataTable columns={COLUMNS} rows={ROWS} rowKey={(row) => row.id} />);

    const row = screen.getByTestId("admin-row-a1");
    expect(row.querySelectorAll("[data-title-tone]")).toHaveLength(0);
  });
});
