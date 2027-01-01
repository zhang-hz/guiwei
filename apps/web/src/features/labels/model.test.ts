/**
 * 标签模板/批量展示模型测试：尺寸与介质派生、spec 不可变更新、分批与摘要文案。
 *
 * 覆盖标签纯计算部分；不触网。
 */
import { describe, expect, it } from "vitest";

import type { CodesSummaryView, LabelEntityView, LabelTemplateSpec } from "@guiwei/shared";

import {
  LABEL_LOCATION_PRINT_DEFAULT,
  LABEL_LOCATION_PRINT_OPTIONS,
  LABEL_RECORD_DEFAULT_RANGE,
  LABEL_RECORD_RANGE_OPTIONS,
  applyCustomSize,
  applyLayout,
  applySizePreset,
  copyTemplateName,
  createLabelRecordFilterState,
  dotsToMm,
  localSpecIssues,
  locationPrintHint,
  mediaHints,
  mediaPresetMismatchText,
  mediaPresetsForSize,
  photoBatchText,
  photoBatches,
  preflightChips,
  printGuideSize,
  reprintDisabledReason,
  isSelectableEntity,
  selectionDisabledReason,
  setFieldEnabled,
  sizeText,
  summarySentence,
  updatePrintCalibration,
  warningTexts,
} from "./model";

describe("位置打印选项", () => {
  it("默认 auto；文案与顺序固定；模板关闭位置字段时说明禁用原因", () => {
    expect(LABEL_LOCATION_PRINT_DEFAULT).toBe("auto");
    expect(LABEL_LOCATION_PRINT_OPTIONS.map((option) => [option.value, option.label])).toEqual([
      ["auto", "默认"],
      ["off", "不打印位置"],
      ["full", "完整位置"],
      ["relative", "相对位置"],
    ]);
    expect(locationPrintHint(true)).toContain("物品在收纳盒内打印相对位置");
    expect(locationPrintHint(true)).not.toContain("当前模板关闭了位置字段");
    expect(locationPrintHint(false)).toContain("当前模板关闭了位置字段");
    expect(locationPrintHint(undefined)).not.toContain("当前模板关闭了位置字段");
  });
});

describe("标签打印记录默认时间范围", () => {
  it("默认最近 7 天（不再默认展示全部历史）；「全部」保留为显式切换项", () => {
    expect(LABEL_RECORD_DEFAULT_RANGE).toBe("7d");
    expect(createLabelRecordFilterState()).toEqual({
      range: "7d",
      entityType: "all",
      action: "all",
    });
    const values = LABEL_RECORD_RANGE_OPTIONS.map((option) => option.value);
    expect(values).toContain("7d");
    expect(values).toContain("today");
    expect(values).toContain("all");
  });
});

/** 默认物品模板 spec（40×30 标准版式）。 */
function specFixture(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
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
      name: { enabled: true, sizePt: 7, maxLines: 4, align: "left" },
      location: { enabled: true, sizePt: 6, maxLines: 2, align: "left" },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: "", sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/** 实体行夹具。 */
function entityFixture(overrides: Partial<LabelEntityView> = {}): LabelEntityView {
  return {
    entityType: "item",
    entityId: "item-1",
    entityName: "护照",
    locationShort: null,
    code: null,
    printState: "noCode",
    contentUpdated: false,
    printSummary: { exportCount: 0, lastExportedAt: null, stuckAt: null },
    entityCreatedAt: "2026-01-01T00:00:00Z",
    entityDeleted: false,
    ...overrides,
  };
}

/** 汇总夹具。 */
function summaryFixture(overrides: Partial<CodesSummaryView> = {}): CodesSummaryView {
  const item = { noCode: 0, unprinted: 0, exported: 0, stuck: 0, retired: 0, total: 0, contentUpdated: 0 };
  return {
    scope: {},
    total: 0,
    entities: { noCode: 0, unprinted: 0, exported: 0, stuck: 0, retired: 0 },
    contentUpdated: 0,
    codes: { active: 0, retired: 0 },
    byType: { item, container: { ...item } },
    generatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("尺寸与介质派生", () => {
  it("dots↔mm 与展示文案按 1 位小数", () => {
    expect(dotsToMm(320)).toBe(40);
    expect(dotsToMm(324)).toBe(40.5);
    expect(sizeText(specFixture())).toBe("40 × 30 毫米");
    expect(printGuideSize(specFixture())).toEqual({ widthMm: 40, heightMm: 30 });
    expect(
      printGuideSize(
        specFixture({
          media: {
            ...specFixture().media,
            print: {
              widthMm: 40.4,
              heightMm: 29.7,
              widthCorrectionPermille: 10,
              heightCorrectionPermille: -10,
            },
          },
        }),
      ),
    ).toEqual({ widthMm: 40.4, heightMm: 29.7 });
  });

  it("校准 permille 派生打印指引，并在尺寸/校准变化时同步 media.print 宽高", () => {
    const calibrated = specFixture({
      media: {
        ...specFixture().media,
        print: { ...specFixture().media.print, widthCorrectionPermille: 50 },
      },
    });
    expect(printGuideSize(calibrated)).toEqual({ widthMm: 42, heightMm: 30 });

    const custom = applyCustomSize(specFixture(), { widthDots: 384, heightDots: 320 });
    expect(custom.size).toEqual({ widthDots: 384, heightDots: 320 });
    expect(custom.media.presetId).toBe("custom");
    expect(custom.media.print).toMatchObject({ widthMm: 48, heightMm: 40 });

    const recalibrated = updatePrintCalibration(custom, { widthCorrectionPermille: 50 });
    expect(recalibrated.media.print.widthCorrectionPermille).toBe(50);
    expect(recalibrated.media.print.widthMm).toBe(50.4);
    expect(recalibrated.media.print.heightMm).toBe(40);
    // 校准不改变布局尺寸（渲染字节/renderKey 不含 media）。
    expect(recalibrated.size).toEqual(custom.size);
  });

  it("介质提示覆盖宽度/连续纸/合成纸", () => {
    expect(mediaHints(specFixture()).join()).toContain("40 毫米宽");
    const hints = mediaHints({
      ...specFixture(),
      media: {
        ...specFixture().media,
        paper: "continuous",
        material: "synthetic",
      },
    }).join();
    expect(hints).toContain("连续纸");
    expect(hints).toContain("合成纸");
  });

  it("尺寸预设切换同步介质预设；极简版式关闭不支持槽位", () => {
    const preset = applySizePreset(specFixture(), "size-48x40");
    expect(preset.size).toEqual({ widthDots: 384, heightDots: 320 });
    expect(preset.media.presetId).toBe("media-48x40-gap");

    const minimal = applyLayout(specFixture(), "minimal");
    expect(minimal.fields.location.enabled).toBe(false);
    expect(minimal.fields.meta.enabled).toBe(false);
    expect(minimal.fields.footer.enabled).toBe(false);
    expect(minimal.fields.separator).toBe(false);
  });

  it("minimal 下禁止重新开启位置槽位（不静默丢弃）", () => {
    const minimal = applyLayout(specFixture(), "minimal");
    expect(setFieldEnabled(minimal, "location", true).fields.location.enabled).toBe(false);
    expect(setFieldEnabled(specFixture(), "location", true).fields.location.enabled).toBe(true);
  });

  it("本地快速阻断：极简开启不支持槽位、footer 空文本、宽高非正", () => {
    const bad = applyLayout(specFixture(), "minimal");
    bad.fields.location = { ...bad.fields.location, enabled: true };
    expect(localSpecIssues(bad).length).toBeGreaterThan(0);
    const footer = specFixture();
    footer.fields.footer = { enabled: true, text: "   ", sizePt: 5.5 };
    expect(localSpecIssues(footer).length).toBeGreaterThan(0);
  });
});

describe("介质预设与尺寸联动", () => {
  it("介质预设只列与当前尺寸一致的项", () => {
    expect(mediaPresetsForSize(specFixture().size).map((preset) => preset.presetId)).toEqual([
      "media-40x30-gap",
    ]);
    expect(
      mediaPresetsForSize({ widthDots: 360, heightDots: 240 }).map((preset) => preset.presetId),
    ).toEqual(["media-45x30-gap"]);
  });

  it("30×40 尺寸自动切极简版式并同步介质预设", () => {
    const next = applySizePreset(specFixture(), "size-30x40");
    expect(next.size).toEqual({ widthDots: 240, heightDots: 320 });
    expect(next.layout).toBe("minimal");
    expect(next.media.presetId).toBe("media-30x40-gap");
    // 极简版式已关闭不支持的槽位，本地不再阻断保存。
    expect(localSpecIssues(next)).toEqual([]);
  });

  it("介质预设与尺寸不一致时本地给出可执行原因", () => {
    const mismatched = specFixture({
      media: {
        ...specFixture().media,
        presetId: "media-45x30-gap",
        print: { ...specFixture().media.print, widthMm: 45 },
      },
    });
    expect(mediaPresetMismatchText(mismatched)).toContain("介质预设与标签尺寸不一致");
    expect(localSpecIssues(mismatched).some((text) => text.includes("介质预设"))).toBe(true);
  });
});

describe("模板复制与警告", () => {
  it("复制名称在家庭内唯一并截断到 60 字符", () => {
    expect(copyTemplateName("物品标签", [])).toBe("物品标签 副本");
    expect(copyTemplateName("物品标签", ["物品标签 副本"])).toBe("物品标签 副本 2");
    expect(copyTemplateName("x".repeat(80), []).length).toBeLessThanOrEqual(60);
  });

  it("警告文案去重且不展示空串", () => {
    expect(
      warningTexts([
        { code: "LABEL_TEXT_TRUNCATED", message: "名称会被截断" },
        { code: "LABEL_TEXT_TRUNCATED", message: "名称会被截断" },
        { code: "LABEL_TEXT_HIDDEN", message: "" },
      ]),
    ).toEqual(["名称会被截断"]);
  });
});

describe("摘要与批量计算", () => {
  it("摘要句区分未打印/完成态/空家庭", () => {
    expect(summarySentence(summaryFixture())).toContain("还没有物品和收纳盒");
    const pending = summaryFixture({
      total: 3,
      byType: {
        item: { noCode: 1, unprinted: 1, exported: 0, stuck: 0, retired: 0, total: 2, contentUpdated: 0 },
        container: { noCode: 0, unprinted: 1, exported: 0, stuck: 0, retired: 0, total: 1, contentUpdated: 0 },
      },
    });
    expect(summarySentence(pending)).toBe("2 件物品、1 个收纳盒还没有打印标签。");
    const done = summaryFixture({
      total: 2,
      byType: {
        item: { noCode: 0, unprinted: 0, exported: 1, stuck: 1, retired: 0, total: 2, contentUpdated: 0 },
        container: { noCode: 0, unprinted: 0, exported: 0, stuck: 0, retired: 0, total: 0, contentUpdated: 0 },
      },
    });
    expect(summarySentence(done)).toContain("都贴好了");
  });

  it("预检 chips 三项之和 = 去重后数量，未预检有明确文案", () => {
    expect(preflightChips(null).text).toBe("未预检");
    const chips = preflightChips({
      counts: { printable: 8, needsAdjust: 1, skipped: 1 },
      items: [],
    });
    expect(chips.text).toBe("可打印 8 / 需调整 1 / 跳过 1");
  });

  it("实体可选性与禁用原因：只有 active 码且不在回收站可选", () => {
    expect(selectionDisabledReason(entityFixture())).toContain("还没有标签码");
    expect(selectionDisabledReason(entityFixture({ printState: "retired" }))).toContain("换新码");
    const active = entityFixture({
      printState: "unprinted",
      code: { id: "c", code: "GW-0123-1000123-0", state: "active", retiredAt: null, retiredReason: null },
    });
    expect(selectionDisabledReason(active)).toBeNull();
    expect(isSelectableEntity(active)).toBe(true);
    const trashed = entityFixture({ ...active, entityDeleted: true });
    expect(isSelectableEntity(trashed)).toBe(false);
    expect(selectionDisabledReason(trashed)).toContain("在回收站");
  });

  it("照片分批每批 ≤9 张且保持顺序", () => {
    expect(photoBatches([])).toEqual([]);
    expect(photoBatches(["a", "b"])).toEqual([["a", "b"]]);
    const codes = Array.from({ length: 10 }, (_, index) => `c${index + 1}`);
    expect(photoBatches(codes).map((batch) => batch.length)).toEqual([9, 1]);
    expect(photoBatches(codes)[1]).toEqual(["c10"]);
    expect(photoBatchText(0, 2, 9)).toBe("第 1/2 批，共 9 张");
  });

  it("重打门禁原因可读（retired / entity_deleted / entity_missing）", () => {
    const record = {
      canReprint: false,
      disabledReason: "retired" as const,
      entityType: "item" as const,
    };
    expect(reprintDisabledReason(record as never)).toContain("换新码");
    expect(
      reprintDisabledReason({ ...record, disabledReason: "entity_deleted" } as never),
    ).toContain("在回收站");
    expect(
      reprintDisabledReason({ ...record, disabledReason: "entity_missing" } as never),
    ).toContain("已删除");
  });
});
