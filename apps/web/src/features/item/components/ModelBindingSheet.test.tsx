import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { entry } = vi.hoisted(() => ({
  entry: {
    id: "model-1",
    name: "预览木盒",
    scope: "system" as const,
    coverUrl: null,
    category: "收纳",
    currentRevision: {
      contentDigest:
        "sha256:1111111111111111111111111111111111111111111111111111111111111111",
    },
  },
}));

vi.mock("../queries", () => ({
  useBindableModelsQuery: () => ({
    data: { items: [entry] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

import { ModelBindingPanel } from "./ModelBindingSheet";

const noop = () => undefined;

describe("模型选择 Sheet 行与文案", () => {
  it("使用用户语言说明，行只保留缩略图/名称/作用域，不展示分类和版本", () => {
    const html = renderToStaticMarkup(
      <ModelBindingPanel
        currentModelId={null}
        currentRevisionDigest={null}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
      />,
    );

    expect(html).toContain("选择后，物品详情会显示这个模型的 3D 外观；之后可随时更换。");
    expect(html).toContain("预览木盒");
    expect(html).toContain("系统模型");
    expect(html).not.toContain("当前版本");
    expect(html).not.toContain("收纳");
    expect(html).not.toContain("精确内容");
  });

  it("已选行标记不可再点，并支持自定义「不关联模型」动作", () => {
    const html = renderToStaticMarkup(
      <ModelBindingPanel
        currentModelId="model-1"
        currentRevisionDigest={entry.currentRevision.contentDigest}
        busy={false}
        online
        error={null}
        onClose={noop}
        onBind={noop}
        onUnbind={noop}
        selectedLabel="已选择"
        unbindLabel="不关联模型"
        backLabel="取消"
      />,
    );

    expect(html).toContain("已选择");
    expect(html).toContain("不关联模型");
    expect(html).toContain("取消");
    expect(html).toContain("disabled");
  });
});
