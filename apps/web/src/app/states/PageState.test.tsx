import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { AppError } from "../../data/http/app-error";
import { PageState } from "./PageState";

describe("页面七态组件", () => {
  it("loading 渲染骨架并标记 busy", () => {
    const html = renderToStaticMarkup(<PageState state="loading" />);
    expect(html).toContain("正在加载");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-testid="page-state-panel"');
    expect(html).toContain('data-state="loading"');
  });

  it("loading 静默骨架：视觉上不出现加载文案，读屏仍播报加载中", () => {
    const html = renderToStaticMarkup(<PageState state="loading" silent />);
    // 不渲染可见标题/说明，只有 sr-only 的加载播报与骨架块。
    expect(html).not.toContain("t-title-3");
    expect(html).not.toContain("内容马上就好");
    expect(html).toContain('class="sr-only"');
    expect(html).toContain('data-silent="1"');
    expect(html).toContain('aria-busy="true"');
  });

  it("权限态说明所需权限（管理员/编辑）", () => {
    const admin = renderToStaticMarkup(
      <PageState state="permission-denied" requiredPermission="admin" />,
    );
    expect(admin).toContain("需要管理员权限");
    expect(admin).toContain('role="alert"');

    const editor = renderToStaticMarkup(
      <PageState state="permission-denied" requiredPermission="editor" />,
    );
    expect(editor).toContain("需要编辑权限");
  });

  it("422 错误按字段错误与状态码生成可读文案", () => {
    const error = new AppError({
      code: "VALIDATION_FAILED",
      status: 422,
      title: "校验失败",
      fieldErrors: [{ path: "name", message: "名称不能为空" }],
    });
    const html = renderToStaticMarkup(<PageState state="error" error={error} />);
    expect(html).toContain("重试");
    // 422 没有专门页面态分支，走通用错误文案；不直接透传字段级内部信息。
    expect(html).toContain("操作没有完成");
  });

  it("错误态把请求编号渲染为可引用的「问题编号」，正文不混技术编号", () => {
    const error = new AppError({
      code: "INTERNAL",
      status: 500,
      requestId: "req_abc123",
      title: "内部标题",
      detail: "堆栈不应出现",
    });
    const html = renderToStaticMarkup(<PageState state="error" error={error} />);
    expect(html).toContain("问题编号 req_abc123");
    expect(html).toContain('data-testid="state-diagnostic"');
    expect(html).not.toContain("堆栈不应出现");
  });

  it("冲突态提供重新加载与保留重做两个动作", () => {
    const html = renderToStaticMarkup(
      <PageState state="conflict" onAction={() => undefined} onSecondaryAction={() => undefined} />,
    );
    expect(html).toContain("家人刚修改过");
    expect(html).toContain("重新加载");
    expect(html).toContain("保留并重做");
  });

  it("ready 直接渲染内容，不包裹状态面板", () => {
    const html = renderToStaticMarkup(
      <PageState state="ready">
        <main>内容</main>
      </PageState>,
    );
    expect(html).toBe("<main>内容</main>");
  });
});
