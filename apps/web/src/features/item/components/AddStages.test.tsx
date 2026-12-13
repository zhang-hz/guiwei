/** @vitest-environment jsdom */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";

import type { Item } from "../../../data/model";
import { makeItemDTO, makeModelRef } from "../test-fixtures";
import { AppError } from "../../../data/http/app-error";

const { mutateMock } = vi.hoisted(() => ({
  mutateMock: vi.fn(),
}));

vi.mock("../mutations", () => ({
  useBindModelToItemMutation: () => ({ mutate: mutateMock, isPending: false }),
}));

vi.mock("../../../components/ItemPreview", () => ({
  ItemPreview: () => <span data-testid="item-preview">3D 预览</span>,
}));

afterEach(() => {
  cleanup();
  mutateMock.mockReset();
});

import { RecognizingStage, SuccessStage } from "./AddStages";

const item: Item = {
  id: "item-draft",
  name: "保温杯",
  category: "厨房",
  color: "#7D8F72",
  size: [7, 22, 7],
  cabinetId: "cab-1",
  roomId: "room-1",
  cellKey: "s0:r0:c0",
  quantity: 1,
  tags: ["常备"],
  addedAt: "刚刚",
  lastUsed: "刚刚",
  status: "stored",
  modelScale: 1,
  rotationY: 0,
};

describe("识别阶段的失败恢复", () => {
  it("上传失败时展示原因、重试与手动兜底入口", () => {
    const html = renderToStaticMarkup(
      <RecognizingStage
        draftItem={item}
        phase="failed"
        error="网络连接失败"
        onRetry={() => undefined}
        onManual={() => undefined}
        onBack={() => undefined}
      />,
    );

    expect(html).toContain("照片没有传上去");
    expect(html).toContain("网络连接失败");
    expect(html).toContain("重试上传");
    expect(html).toContain("先手动填写（不带照片）");
    expect(html).toContain("返回重拍");
  });

  it("上传中按真实进度渲染进度条", () => {
    const html = renderToStaticMarkup(
      <RecognizingStage draftItem={item} phase="uploading" progress={0.4} />,
    );

    expect(html).toContain("正在上传照片…");
    expect(html).toMatch(/width:40%/);
  });
});

describe("成功页动作", () => {
  it("有柜体时展示 3D 柜子入口", () => {
    const html = renderToStaticMarkup(
      <SuccessStage
        draftItem={item}
        isEdit={false}
        locationText="书房 / 抽屉柜 / 第 1 层"
        onViewItem={() => undefined}
        onOpenCabinet={() => undefined}
        onContinue={() => undefined}
        onHome={() => undefined}
      />,
    );

    expect(html).toContain("查看物品");
    expect(html).toContain("在 3D 柜子里看看");
    expect(html).toContain("继续添加");
    expect(html).toContain("回到首页");
    expect(html).toContain("书房 / 抽屉柜 / 第 1 层");
  });

  it("待归位物品不展示柜体入口", () => {
    const html = renderToStaticMarkup(
      <SuccessStage
        draftItem={{ ...item, cabinetId: "" }}
        isEdit={false}
        locationText="待归位"
        onViewItem={() => undefined}
        onContinue={() => undefined}
        onHome={() => undefined}
      />,
    );

    expect(html).toContain("查看物品");
    expect(html).not.toContain("在 3D 柜子里看看");
    expect(html).toContain("已放入待归位");
    expect(html).toContain("之后可以在待归位页统一安排位置");
  });
});

describe("成功页直接绑定模型", () => {
  it("传入可绑定 item 时出现绑定入口", () => {
    const bindItem = makeItemDTO();
    const html = renderToStaticMarkup(
      <SuccessStage
        draftItem={item}
        isEdit={false}
        locationText="待归位"
        onViewItem={() => undefined}
        onContinue={() => undefined}
        onHome={() => undefined}
        bindModelItem={bindItem}
        onModelBound={() => undefined}
      />,
    );

    expect(html).toContain('data-testid="add-success-bind-model"');
    // 成功页入口文案按模型关联行重做为「选择模型」；Sheet 标题仍为「绑定模型」。
    expect(html).toContain("选择模型");
    expect(html).not.toContain('data-testid="add-success-bound-model"');
  });

  it("已绑定后成功页回显模型名，便于确认绑定结果", () => {
    const boundItem = makeItemDTO({
      model: makeModelRef({ modelName: "预览木盒" }),
    });
    const html = renderToStaticMarkup(
      <SuccessStage
        draftItem={item}
        isEdit={false}
        locationText="待归位"
        onViewItem={() => undefined}
        onContinue={() => undefined}
        onHome={() => undefined}
        bindModelItem={boundItem}
        onModelBound={() => undefined}
      />,
    );

    expect(html).toContain('data-testid="add-success-bound-model"');
    expect(html).toContain("已把「预览木盒」关联到这件物品。");
    expect(html).toContain("更换模型");
  });
});

const prebindItem = () => makeItemDTO();
const preselect = {
  modelId: "model-doc-1",
  revisionDigest:
    "sha256:2222222222222222222222222222222222222222222222222222222222222222",
  modelName: "预览木盒",
  scope: "system" as const,
};

describe("成功页预选模型自动绑定", () => {
  it("自动绑定失败显示可读原因，并提供重试与手动绑定入口", async () => {
    mutateMock.mockImplementation((_variables, options) => {
      options?.onError(
        new AppError({ code: "REVISION_MISMATCH", status: 409, title: "模型目录版本已变化" }),
      );
    });
    render(
      <SuccessStage
        draftItem={item}
        isEdit={false}
        locationText="待归位"
        onViewItem={() => undefined}
        onContinue={() => undefined}
        onHome={() => undefined}
        bindModelItem={prebindItem()}
        onModelBound={() => undefined}
        preselectedModel={preselect}
      />,
    );

    // 409 冲突（revision 已变化）展示可恢复动作文案；服务端 code-only/技术性 detail 不直接进 UI。
    await waitFor(() =>
      expect(screen.getByTestId("add-auto-bind-error").textContent).toContain(
        "重试或手动选择模型",
      ),
    );
    expect(screen.getByTestId("add-auto-bind-retry").textContent).toContain("重试");
    expect(screen.getByTestId("add-success-bind-model").textContent).toContain("手动选择模型");
  });

  it("自动绑定成功回传创建后 item，成功页显示模型名", async () => {
    mutateMock.mockImplementation((_variables, options) => {
      options?.onSuccess({
        item: makeItemDTO({ model: makeModelRef({ modelName: "预览木盒" }) }),
      });
    });
    function Harness() {
      const [created, setCreated] = useState(prebindItem());
      return (
        <SuccessStage
          draftItem={item}
          isEdit={false}
          locationText="待归位"
          onViewItem={() => undefined}
          onContinue={() => undefined}
          onHome={() => undefined}
          bindModelItem={created}
          onModelBound={setCreated}
          preselectedModel={preselect}
        />
      );
    }
    render(<Harness />);

    await waitFor(() =>
      expect(screen.getByTestId("add-success-bound-model").textContent).toContain(
        "已把「预览木盒」关联到这件物品。",
      ),
    );
    expect(screen.getByTestId("add-success-bind-model").textContent).toContain("更换模型");
  });
});
