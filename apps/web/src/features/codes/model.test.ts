/**
 * 标签码展示模型测试：状态句、错误映射、相对时间与解析分类。
 *
 * 覆盖 AC18/AC25 的文案与恢复出口；不触网、不渲染。
 */
import { describe, expect, it } from "vitest";

import type { LabelEntityView, LabelPrintView } from "@guiwei/shared";

import { AppError } from "../../data/http/app-error";
import {
  canPrintPrintState,
  describeLabelError,
  entityLabelCaption,
  printRecordTime,
  printStateSentence,
  resolveViewKind,
  retiredSentence,
} from "./model";

/** 实体行夹具（active 码、已导出未贴好）。 */
function entityFixture(overrides: Partial<LabelEntityView> = {}): LabelEntityView {
  return {
    entityType: "item",
    entityId: "item-1",
    entityName: "护照",
    locationShort: "书房 · 抽屉柜 · 左区",
    code: {
      id: "code-1",
      code: "GW-0123-1000123-0",
      state: "active",
      retiredAt: null,
      retiredReason: null,
    },
    printState: "exported",
    contentUpdated: false,
    printSummary: { exportCount: 1, lastExportedAt: "2026-01-01T00:00:00Z", stuckAt: null },
    entityCreatedAt: "2025-12-01T00:00:00Z",
    entityDeleted: false,
    ...overrides,
  };
}

/** 记录夹具。 */
function recordFixture(overrides: Partial<LabelPrintView> = {}): LabelPrintView {
  return {
    id: "print-1",
    code: "GW-0123-1000123-0",
    codeId: "code-1",
    action: "exported",
    entityType: "item",
    entityId: "item-1",
    entityNameSnapshot: "护照",
    templateId: "tpl-1",
    templateNameSnapshot: "物品标签",
    templateSnapshot: {
      format: 1,
      dpi: 203,
      kind: "item",
      layout: "standard",
      size: { widthDots: 320, heightDots: 240 },
      media: {
        presetId: "media-40x30-gap",
        paper: "gap",
        material: "thermal",
        print: {
          widthMm: 40,
          heightMm: 30,
          widthCorrectionPermille: 0,
          heightCorrectionPermille: 0,
        },
        offsetDots: { x: 0, y: 0 },
        calibratedAt: null,
        note: "",
      },
      fields: {
        name: { enabled: true, sizePt: 7, maxLines: 3, align: "left" },
        location: { enabled: true, sizePt: 6, maxLines: 2, align: "left" },
        meta: { enabled: false, sizePt: 5.5 },
        footer: { enabled: false, text: "", sizePt: 5.5 },
        separator: false,
      },
    },
    fieldsSnapshot: {
      name: "护照",
      location: "书房 · 抽屉柜 · 左区",
      meta: null,
      footer: null,
      shortCode: "GW-0123-1000123-0",
      displayWidths: { name: 2, location: 8, meta: 0, footer: 0 },
    },
    variant: "label_pdf",
    widthDots: 320,
    heightDots: 240,
    renderKey: "a".repeat(64),
    rendererVersion: "label-renderer/1",
    createdAt: "2026-01-02T08:00:00Z",
    actorName: null,
    canReprint: true,
    disabledReason: null,
    ...overrides,
  };
}

describe("实体标签状态句", () => {
  it("五种互斥状态各有用户可读状态句", () => {
    expect(printStateSentence(entityFixture({ printState: "unprinted" }))).toBe(
      "打一张标签贴上去",
    );
    expect(printStateSentence(entityFixture({ printState: "exported" }))).toBe(
      "已导出，还没确认贴好",
    );
    expect(
      printStateSentence(
        entityFixture({
          printState: "stuck",
          printSummary: {
            exportCount: 1,
            lastExportedAt: "2026-01-01T00:00:00Z",
            stuckAt: "2026-01-02T00:00:00Z",
          },
        }),
        { now: new Date("2026-01-02T01:00:00Z").getTime() },
      ),
    ).toContain("已贴好 · ");
    expect(printStateSentence(entityFixture({ printState: "retired" }))).toBe(
      "标签已停用，需要换新码",
    );
  });

  it("内容有更新叠加到次行说明，且只有可打印状态才能补打", () => {
    const caption = entityLabelCaption(entityFixture({ contentUpdated: true }), {
      now: new Date("2026-01-03T00:00:00Z").getTime(),
    });
    expect(caption).toContain("上次导出后名称或位置有更新");
    expect(canPrintPrintState("noCode")).toBe(false);
    expect(canPrintPrintState("retired")).toBe(false);
    expect(canPrintPrintState("exported")).toBe(true);
  });
});

describe("错误码映射与恢复出口", () => {
  it("每个标签域错误码都有用户文案与是否可重试", () => {
    const retired = describeLabelError(
      new AppError({ code: "CODE_RETIRED", status: 409, title: "CODE_RETIRED" }),
    );
    expect(retired.title).toContain("标签已停用");
    expect(retired.retryable).toBe(false);

    const stale = describeLabelError(
      new AppError({ code: "LABEL_RENDER_KEY_STALE", status: 409, title: "stale" }),
    );
    expect(stale.action).toBe("regenerate");

    const limited = describeLabelError(
      new AppError({ code: "RATE_LIMITED", status: 429, title: "limited", retryAfter: 12 }),
    );
    expect(limited.title).toContain("12");

    const unknown = describeLabelError(new Error("boom"));
    expect(unknown.title.length).toBeGreaterThan(0);
  });

  it("解析结果分类覆盖 hit/回收站/停用/未知", () => {
    expect(
      resolveViewKind({
        kind: "hit",
        code: "GW-0123-1000123-0",
        codeId: "code-1",
        entityType: "item",
        item: { id: "i", name: "n", photoFileId: null, categoryPath: null, status: "stored", quantity: 1, unit: "件" },
        location: { path: "书房", roomName: "书房", cabinetId: null, cabinetName: null, cellKey: null, containerId: null },
      }),
    ).toBe("hit-item");
    expect(
      resolveViewKind({ kind: "target_deleted", code: "c", codeId: "id", entityType: "container", entityId: "e", restoreAvailable: true }),
    ).toBe("target-deleted");
    expect(
      resolveViewKind({ kind: "retired", code: "c", codeId: "id", retiredAt: null, retiredReason: "manual" }),
    ).toBe("retired");
    expect(resolveViewKind({ kind: "unknown" })).toBe("unknown");
  });
});

describe("记录与停用文案", () => {
  it("停用句包含人话原因，不出现枚举值", () => {
    const sentence = retiredSentence("2026-01-02T08:00:00Z", "label_damaged");
    expect(sentence).toContain("标签损坏");
    expect(sentence).not.toContain("label_damaged");
  });

  it("记录时间按家庭时区展示相对时间", () => {
    const text = printRecordTime(recordFixture().createdAt, "Asia/Shanghai");
    expect(typeof text).toBe("string");
    expect(text.length).toBeGreaterThan(0);
  });
});
