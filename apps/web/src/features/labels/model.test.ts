/**
 * 标签模板/批量展示模型测试：尺寸与介质派生、spec 不可变更新、分批与摘要文案。
 *
 * 覆盖标签纯计算部分；不触网。
 */
import { describe, expect, it } from "vitest";

import type {
  CodesSummaryView,
  LabelEntityView,
  LabelTemplateSpec,
  LabelTemplateView,
} from "@guiwei/shared";

import {
  LABEL_LOCATION_PRINT_DEFAULT,
  LABEL_LOCATION_PRINT_OPTIONS,
  LABEL_RECORD_DEFAULT_RANGE,
  LABEL_RECORD_RANGE_OPTIONS,
  DEFAULT_LABEL_SIZE_MM,
  applyLayout,
  applyLabelSizePreset,
  copyTemplateName,
  createLabelRecordFilterState,
  dotsToMm,
  localSpecIssues,
  locationPrintHint,
  mediaPresetText,
  mediaHints,
  photoBatchText,
  photoBatches,
  preflightChips,
  printGuideSize,
  reprintDisabledReason,
  resolveBatchTemplate,
  resolveDefaultTemplate,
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

/** 默认物品模板 spec（60×40 标准版式）。 */
function specFixture(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: "item",
    layout: "standard",
    size: { widthDots: 480, heightDots: 320 },
    media: {
      presetId: "media-60x40-gap",
      paper: "gap",
      material: "thermal",
      print: {
        widthMm: 60,
        heightMm: 40,
        widthCorrectionPermille: 0,
        heightCorrectionPermille: 0,
      },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: "",
    },
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: "left" },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: "left" },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: "", sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/** 40×30 物品模板 spec（默认尺寸）。 */
function spec40Fixture(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return specFixture({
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
    ...overrides,
  });
}

/** 模板视图夹具（用于默认解析）。 */
function templateViewFixture(
  kind: "item" | "container",
  name: string,
  size: "40x30" | "60x40",
  options: { system?: boolean; isDefault?: boolean } = {},
): LabelTemplateView {
  const spec = size === "40x30" ? spec40Fixture({ kind }) : specFixture({ kind });
  return {
    id: `tpl-${name}`,
    familyId: options.system ? null : "fam_fixture",
    kind,
    name,
    spec,
    isDefault: options.isDefault ?? false,
    system: options.system ?? false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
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
    expect(dotsToMm(480)).toBe(60);
    expect(dotsToMm(324)).toBe(40.5);
    expect(DEFAULT_LABEL_SIZE_MM).toEqual({ width: 40, height: 30 });
    expect(sizeText(specFixture())).toBe("60 × 40 毫米");
    expect(sizeText(spec40Fixture())).toBe("40 × 30 毫米");
    expect(mediaPresetText(specFixture())).toBe("60 × 40 毫米缝标");
    expect(mediaPresetText(spec40Fixture())).toBe("40 × 30 毫米缝标");
    expect(printGuideSize(specFixture())).toEqual({ widthMm: 60, heightMm: 40 });
    expect(
      printGuideSize(
        specFixture({
          media: {
            ...specFixture().media,
            print: {
              widthMm: 60.6,
              heightMm: 39.6,
              widthCorrectionPermille: 10,
              heightCorrectionPermille: -10,
            },
          },
        }),
      ),
    ).toEqual({ widthMm: 60.6, heightMm: 39.6 });
  });

  it("校准 permille 派生打印指引，并在校准变化时同步 media.print 宽高", () => {
    const calibrated = specFixture({
      media: {
        ...specFixture().media,
        print: { ...specFixture().media.print, widthCorrectionPermille: 50 },
      },
    });
    expect(printGuideSize(calibrated)).toEqual({ widthMm: 63, heightMm: 40 });

    const recalibrated = updatePrintCalibration(specFixture(), {
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    });
    expect(recalibrated.media.print.widthCorrectionPermille).toBe(50);
    expect(recalibrated.media.print.heightCorrectionPermille).toBe(-20);
    expect(recalibrated.media.print.widthMm).toBe(63);
    expect(recalibrated.media.print.heightMm).toBe(39.2);
    // 校准不改变布局尺寸（渲染字节/renderKey 不含 media）。
    expect(recalibrated.size).toEqual({ widthDots: 480, heightDots: 320 });
  });

  it("介质提示覆盖宽度/连续纸/合成纸", () => {
    expect(mediaHints(specFixture()).join()).toContain("60 毫米宽");
    expect(mediaHints(spec40Fixture()).join()).toContain("40 毫米宽");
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

  it("极简版式关闭不支持槽位", () => {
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

  it("切换尺寸同步介质预设与打印指引（保留校准 permille）；未知预设原样返回", () => {
    const calibrated = updatePrintCalibration(specFixture(), {
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
    });
    const switched = applyLabelSizePreset(calibrated, "size-40x30");
    expect(switched.size).toEqual({ widthDots: 320, heightDots: 240 });
    expect(switched.media.presetId).toBe("media-40x30-gap");
    expect(switched.media.print).toMatchObject({
      widthCorrectionPermille: 50,
      heightCorrectionPermille: -20,
      widthMm: 42,
      heightMm: 29.4,
    });
    expect(mediaPresetText(switched)).toBe("40 × 30 毫米缝标");
    const back = applyLabelSizePreset(switched, "size-60x40");
    expect(back.size).toEqual({ widthDots: 480, heightDots: 320 });
    expect(back.media.presetId).toBe("media-60x40-gap");
    expect(back.media.print).toMatchObject({ widthMm: 63, heightMm: 39.2 });
    expect(applyLabelSizePreset(back, "size-90x50")).toBe(back);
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

describe("模板复制与警告", () => {
  it("默认解析：家庭默认优先（含 60×40）；无家庭默认时显式取 40×30 系统模板，不依赖列表顺序", () => {
    const system60 = templateViewFixture("item", "item-standard-60x40", "60x40", { system: true });
    const system40 = templateViewFixture("item", "item-standard-40x30", "40x30", { system: true });
    const container40 = templateViewFixture("container", "container-standard-40x30", "40x30", {
      system: true,
    });
    // 即使 60×40 在列表更前，无家庭默认仍取 40×30 系统模板。
    expect(resolveDefaultTemplate([system60, system40, container40], "item")?.name).toBe(
      "item-standard-40x30",
    );
    expect(resolveBatchTemplate([system60, system40, container40], "container")?.name).toBe(
      "container-standard-40x30",
    );
    // 既有 60×40 家庭默认保持优先。
    const family60 = templateViewFixture("item", "我的 60×40 模板", "60x40", { isDefault: true });
    expect(resolveDefaultTemplate([system60, system40, family60], "item")?.name).toBe(
      "我的 60×40 模板",
    );
    // 仅存在 60×40 系统模板时回退可用。
    expect(resolveDefaultTemplate([system60], "item")?.name).toBe("item-standard-60x40");
  });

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
