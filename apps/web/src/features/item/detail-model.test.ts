import { describe, expect, it } from "vitest";
import type { ItemDTO as ItemDTOType, ItemHistoryEvent } from "@guiwei/shared";
import { LocationTreeResponse } from "@guiwei/shared";

import { makeItemDTO as makeItem } from "./test-fixtures";
import {
  DEFAULT_PREVIEW_SIZE_CM,
  itemContextActions,
  itemSceneDeepLink,
  modelOverrideView,
  modelOverrideDraft,
  modelStatusView,
  percentFromScale,
  previewItemOf,
  previousModelBinding,
  scaleFromPercent,
  sortedPhotos,
} from "./detail-model";

/** 位置树夹具：一个柜体格位里放一个收纳盒。 */
const tree = LocationTreeResponse.parse({
  rooms: [
    {
      id: "room-1",
      name: "书房",
      sortOrder: 0,
      cabinets: [
        {
          id: "cab-1",
          name: "抽屉柜",
          template: "drawer_unit",
          structureRevision: 1,
          cells: [
            {
              key: "cab-1:s0:r0:c0",
              kind: "drawer",
              x: 0,
              y: 0,
              w: 1,
              h: 1,
              capacity: { usedPoints: 1, capacityPoints: 4, over: 0, displayOnly: true },
              itemCount: 0,
              containerCount: 1,
              structureRevision: 1,
              label: "第 1 层",
              containers: [
                {
                  id: "box-1",
                  name: "收纳盒",
                  depth: 0,
                  itemCount: 1,
                  children: [{ id: "box-child", name: "分隔盒", depth: 1, itemCount: 1 }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  inbox: { itemCount: 0, containerCount: 0 },
});

/** 模型绑定夹具。 */
function model(overrides: Partial<NonNullable<ItemDTOType["model"]>> = {}): NonNullable<ItemDTOType["model"]> {
  return {
    modelId: "model-doc-1",
    modelName: "示例模型",
    scope: "system",
    revisionDigest: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
    currentRevisionDigest: "sha256:3333333333333333333333333333333333333333333333333333333333333333",
    thumbUrl: null,
    manifestUrl: "/api/v1/models/model-doc-1/revisions/sha256:2222222222222222222222222222222222222222222222222222222222222222",
    overrides: {},
    resolvedStatus: "exact",
    unavailableReason: null,
    ...overrides,
  };
}

/** 历史事件夹具。 */
function event(overrides: Partial<ItemHistoryEvent>): ItemHistoryEvent {
  return {
    id: "event-1",
    type: "model_changed",
    at: "2026-01-01T00:00:00Z",
    actor: { memberId: "m-1", displayName: "林先生" },
    data: {},
    ...overrides,
  };
}

describe("预览尺寸与精确 revision 绑定", () => {
  it("预览尺寸取物品真实 dimensionsCm；模型绑定保留精确内容摘要", () => {
    const item = makeItem({
      dimensionsCm: { w: 10, h: 5, d: 3 },
      model: model(),
    });
    const preview = previewItemOf(item);
    expect(preview.size).toEqual([10, 5, 3]);
    expect(preview.model).toMatchObject({
      modelId: "model-doc-1",
      revisionDigest: "sha256:2222222222222222222222222222222222222222222222222222222222222222",
    });
  });
});

describe("3D 预览映射", () => {
  it("没有模型时按统一占位尺寸渲染预览（不读形状属性）", () => {
    const item = makeItem();
    const preview = previewItemOf(item);

    expect(preview.color).toBe("#C9805C");
    expect(preview.size).toEqual([7, 22, 7]);
    expect(preview.modelScale).toBe(1);
    expect(preview.rotationY).toBe(0);
    expect(modelStatusView(item.model).key).toBe("none");
  });

  it("历史色名归一为 hex，未知色名保留原文交由渲染层忽略", () => {
    expect(previewItemOf(makeItem({ color: "黑色" })).color).toBe("#2B2B2B");
    expect(previewItemOf(makeItem({ color: "玫瑰金" })).color).toBe("玫瑰金");
    expect(
      previewItemOf(makeItem({ color: "黑色", model: model({ overrides: { primaryColor: "黑色" } }) }))
        .color,
    ).toBe("#2B2B2B");
  });

  it("模型覆盖草稿回落到归一后的物品颜色", () => {
    expect(modelOverrideDraft(makeItem({ color: "黑色" })).primaryColor).toBe("#2B2B2B");
    expect(
      modelOverrideDraft(makeItem({ color: "玫瑰金", model: model({ overrides: { primaryColor: "#7D8F72" } }) }))
        .primaryColor,
    ).toBe("#7D8F72");
  });

  it("覆盖参数优先于物品颜色，角度转弧度", () => {
    const item = makeItem({
      model: model({ overrides: { primaryColor: "#7D8F72", scale: 1.35, rotationY: 90 } }),
    });
    const preview = previewItemOf(item);

    expect(preview.color).toBe("#7D8F72");
    expect(preview.modelScale).toBe(1.35);
    expect(preview.rotationY).toBeCloseTo(Math.PI / 2);
    expect(modelOverrideView(item.model).scalePercent).toBe(135);
  });

  it("缺失物品尺寸时用统一占位尺寸", () => {
    const item = makeItem({ dimensionsCm: null });
    const preview = previewItemOf(item);

    expect(preview.size).toEqual(DEFAULT_PREVIEW_SIZE_CM);
  });
});

describe("模型覆盖范围", () => {
  it("百分比与契约 scale 双向换算并夹取边界", () => {
    expect(scaleFromPercent(60)).toBe(0.6);
    expect(scaleFromPercent(170)).toBe(1.7);
    expect(scaleFromPercent(20)).toBe(0.6);
    expect(scaleFromPercent(400)).toBe(1.7);
    expect(percentFromScale(1.234)).toBe(123);
  });

  it("越界的服务端覆盖值回落到合法区间", () => {
    const view = modelOverrideView(model({ overrides: { scale: 3, rotationY: -20 } }));

    expect(view.scale).toBe(1.7);
    expect(view.rotationY).toBe(0);
  });
});

describe("模型解析状态", () => {
  it("区分无模型、精确可用与不可用原因", () => {
    expect(modelStatusView(null).key).toBe("none");
    expect(modelStatusView(model()).key).toBe("exact");
    const unavailable = modelStatusView(
      model({ resolvedStatus: "unavailable", unavailableReason: "asset_missing" }),
    );
    expect(unavailable.key).toBe("unavailable");
    expect(unavailable.note).toContain("内容资产缺失");
  });
});

describe("回退目标（基于历史绑定）", () => {
  it("跳过与当前绑定相同的记录，返回上一次更换的模型", () => {
    const current = model({ modelId: "doc-new", revisionDigest: "sha256:aaaa" });
    const events = [
      event({ id: "e3", data: { modelId: "doc-new", revisionDigest: "sha256:aaaa" } }),
      event({ id: "e2", data: { modelId: "doc-old", revisionDigest: "sha256:bbbb" } }),
      event({ id: "e1", data: { modelId: "doc-first", revisionDigest: "sha256:cccc" } }),
    ];

    expect(previousModelBinding(events, current)).toEqual({
      modelId: "doc-old",
      revisionDigest: "sha256:bbbb",
      at: "2026-01-01T00:00:00Z",
    });
  });

  it("历史里没有更换记录时没有回退目标", () => {
    expect(
      previousModelBinding(
        [event({ data: { modelId: "doc-new", revisionDigest: "sha256:dddd" } })],
        model({ modelId: "doc-new", revisionDigest: "sha256:dddd" }),
      ),
    ).toBeNull();
    expect(previousModelBinding([], null)).toBeNull();
  });
});

describe("照片与菜单派生", () => {
  it("照片排序主图在前", () => {
    const photos = [
      { id: "p2", fileId: "f2", sortOrder: 2, isPrimary: false, url: "u2", thumbUrl: "t2", width: null, height: null },
      { id: "p1", fileId: "f1", sortOrder: 1, isPrimary: true, url: "u1", thumbUrl: "t1", width: null, height: null },
    ];

    expect(sortedPhotos(photos).map((photo) => photo.id)).toEqual(["p1", "p2"]);
  });

  it("只读/离线/已删除时菜单入口保留并给出原因", () => {
    const viewer = itemContextActions({
      canWrite: false,
      online: true,
      deleted: false,
      isFavorite: false,
      hasScene: true,
    });
    expect(viewer.map((action) => action.id)).toEqual([
      "edit",
      "move",
      "inbox",
      "favorite",
      "view3d",
      "delete",
    ]);
    // viewer 可收藏/看 3D，其余写入口禁用并解释。
    expect(viewer.filter((action) => action.disabled).map((action) => action.id)).toEqual([
      "edit",
      "move",
      "inbox",
      "delete",
    ]);
    expect(viewer[0]?.reason).toContain("只读");

    const offline = itemContextActions({
      canWrite: true,
      online: false,
      deleted: false,
      isFavorite: false,
      hasScene: true,
    });
    expect(offline[0]?.reason).toContain("离线");
    expect(offline.find((action) => action.id === "favorite")?.reason).toContain("收藏");

    const deleted = itemContextActions({
      canWrite: true,
      online: true,
      deleted: true,
      isFavorite: false,
      hasScene: true,
    });
    expect(deleted[0]?.reason).toContain("回收站");
    expect(deleted.map((action) => action.id)).toContain("restore");
    expect(deleted.map((action) => action.id)).not.toContain("delete");

    const noScene = itemContextActions({
      canWrite: true,
      online: true,
      deleted: false,
      isFavorite: false,
      hasScene: false,
    });
    expect(noScene.find((action) => action.id === "view3d")?.reason).toContain("柜体位置");

    const editor = itemContextActions({
      canWrite: true,
      online: true,
      deleted: false,
      isFavorite: true,
      hasScene: true,
    });
    expect(editor.every((action) => action.disabled)).toBe(false);
    expect(editor.find((action) => action.id === "favorite")?.label).toBe("取消收藏");
    expect(editor.find((action) => action.id === "delete")?.danger).toBe(true);

    const inbox = itemContextActions({
      canWrite: true,
      online: true,
      deleted: false,
      isFavorite: false,
      hasScene: false,
      inbox: true,
    });
    expect(inbox.find((action) => action.id === "move")?.label).toBe("归位到…");
    expect(inbox.find((action) => action.id === "inbox")?.disabled).toBe(true);
    expect(inbox.find((action) => action.id === "inbox")?.reason).toContain("已经在待归位");
  });
});

describe("物品 → 柜体 3D 深链", () => {
  it("直接摆在格位的物品带 focus 与 cell", () => {
    const item = makeItem({ id: "item-1", cabinetId: "cab-1", cellKey: "cab-1:s0:r0:c0", containerId: null });
    expect(itemSceneDeepLink(item, tree)).toBe(
      "/cabinets/cab-1?focus=item-1&cell=cab-1%3As0%3Ar0%3Ac0",
    );
  });

  it("容器内物品从位置树补格位，容器链由柜体场景按 focus 展开", () => {
    const item = makeItem({ id: "item-2", cabinetId: "cab-1", cellKey: null, containerId: "box-1" });
    expect(itemSceneDeepLink(item, tree)).toBe(
      "/cabinets/cab-1?focus=item-2&cell=cab-1%3As0%3Ar0%3Ac0",
    );
  });

  it("子盒内物品也从位置树补出父盒所在格位", () => {
    const item = makeItem({ id: "item-3", cabinetId: "cab-1", cellKey: null, containerId: "box-child" });
    expect(itemSceneDeepLink(item, tree)).toBe(
      "/cabinets/cab-1?focus=item-3&cell=cab-1%3As0%3Ar0%3Ac0",
    );
  });

  it("无柜体位置（待归位/仅房间）不生成 3D 入口", () => {
    expect(itemSceneDeepLink(makeItem({ cabinetId: null, cellKey: null, containerId: null }), tree)).toBeNull();
    const containerWithoutTree = makeItem({ cabinetId: "cab-1", cellKey: null, containerId: "box-1" });
    expect(itemSceneDeepLink(containerWithoutTree, undefined)).toBe("/cabinets/cab-1?focus=item-1");
  });
});
