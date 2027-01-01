/**
 * 标签位置打印纯函数测试（无数据库/无渲染）。
 *
 * 覆盖：auto 解析、格位/顶层盒/子盒/待归位与容器待归位在四模式下的完整/相对路径、
 * 空位置警告抑制、locationShort 不变、缺字预检输入与内容更新判定。
 *
 * 依据：`docs/architecture/implementation/data-and-api.md` §4.9、§7.19；
 * `docs/design/pages/label-sheet.md`。
 */
import { describe, expect, it } from 'vitest';

import type { LabelTemplateSpec } from '@guiwei/shared';

import { labelGlyphTextOf } from './fields.js';
import { locationShortOf, type LabelEntityRow } from './entity-port.js';
import {
  entityContentMatchesAnyLocationPrint,
  entityFields,
  entityFieldsSnapshot,
  entityLocationText,
  resolveLabelLocationPrint,
} from './snapshot.js';

/** 默认物品标准模板 spec（与系统模板一致）。 */
function itemSpec(overrides: Partial<LabelTemplateSpec> = {}): LabelTemplateSpec {
  return {
    format: 1,
    dpi: 203,
    kind: 'item',
    layout: 'standard',
    size: { widthDots: 320, heightDots: 240 },
    media: {
      presetId: 'media-40x30-gap',
      paper: 'gap',
      material: 'thermal',
      print: { widthMm: 40, heightMm: 30, widthCorrectionPermille: 0, heightCorrectionPermille: 0 },
      offsetDots: { x: 0, y: 0 },
      calibratedAt: null,
      note: '',
    },
    fields: {
      name: { enabled: true, sizePt: 8, maxLines: 4, align: 'left' },
      location: { enabled: true, sizePt: 6.5, maxLines: 2, align: 'left' },
      meta: { enabled: false, sizePt: 5.5 },
      footer: { enabled: false, text: '', sizePt: 5.5 },
      separator: false,
    },
    ...overrides,
  };
}

/** 容器标准模板 spec（meta 关闭，避免颜色/家庭名影响位置断言）。 */
function containerSpec(): LabelTemplateSpec {
  return itemSpec({ kind: 'container' });
}

/** 实体投影夹具。 */
function entityRow(overrides: Partial<LabelEntityRow> = {}): LabelEntityRow {
  return {
    entityType: 'item',
    entityId: '00000000-0000-4000-8000-000000000001',
    name: '示例物品',
    createdAt: new Date(0),
    deletedAt: null,
    roomId: null,
    roomName: '书房',
    cabinetId: null,
    cabinetName: '收纳橱',
    cellKey: null,
    cellLabel: '第 1 层',
    containerId: null,
    containerName: null,
    containerChain: [],
    itemCount: null,
    color: null,
    ...overrides,
  };
}

describe('位置打印模式与路径', () => {
  const code = 'GW-0123-1000123-0';
  const room = '书房';
  const cabinet = '收纳橱';
  const cell = '第 3 层';
  const atCell = entityRow({ roomName: room, cabinetName: cabinet, cellLabel: cell });
  const inTopBox = entityRow({
    name: '盒内物品',
    roomName: room,
    cabinetName: cabinet,
    cellLabel: cell,
    containerId: 'container-top',
    containerName: '文件盒',
    containerChain: ['文件盒'],
  });
  const inChildBox = entityRow({
    name: '子盒物品',
    roomName: room,
    cabinetName: cabinet,
    cellLabel: cell,
    containerId: 'container-child',
    containerName: '分层盒',
    containerChain: ['文件盒', '分层盒'],
  });
  const topContainer = entityRow({
    entityType: 'container',
    name: '顶层收纳盒',
    roomName: room,
    cabinetName: cabinet,
    cellLabel: cell,
  });
  const childContainer = entityRow({
    entityType: 'container',
    name: '标签子盒',
    roomName: room,
    cabinetName: cabinet,
    cellLabel: cell,
    containerChain: ['文件盒'],
  });
  const containerTemplate = containerSpec();

  /** 取指定模式的 location 快照（分隔符已收紧）。 */
  function locationOf(
    row: LabelEntityRow,
    mode: 'auto' | 'off' | 'full' | 'relative',
    spec = itemSpec(),
  ): string | null {
    return entityFieldsSnapshot(row, '测试家庭', spec, code, mode).location;
  }

  /** 仅取位置隐藏警告。 */
  function locationHiddenWarnings(
    row: LabelEntityRow,
    mode: 'auto' | 'off' | 'full' | 'relative',
    spec = itemSpec(),
  ): number {
    return entityFields(row, '测试家庭', spec, code, mode).warnings.filter(
      (warning) => warning.code === 'LABEL_TEXT_HIDDEN' && warning.field === 'location',
    ).length;
  }

  it('auto 按放置解析：物品在盒内为相对、不在盒内为不打印、收纳盒为相对', () => {
    expect(resolveLabelLocationPrint(atCell)).toBe('off');
    expect(resolveLabelLocationPrint(inTopBox)).toBe('relative');
    expect(resolveLabelLocationPrint(inChildBox)).toBe('relative');
    expect(resolveLabelLocationPrint(topContainer)).toBe('relative');
    expect(resolveLabelLocationPrint(childContainer)).toBe('relative');
    expect(resolveLabelLocationPrint(inTopBox, 'full')).toBe('full');
    expect(entityLocationText(inTopBox, 'off')).toBeNull();
  });

  it('物品直接放格位：完整/相对同为房间·柜体·格位，默认不打印且不告警', () => {
    const full = `${room}·${cabinet}·${cell}`;
    expect(locationOf(atCell, 'full')).toBe(full);
    expect(locationOf(atCell, 'relative')).toBe(full);
    expect(locationOf(atCell, 'auto')).toBeNull();
    expect(locationOf(atCell, 'off')).toBeNull();
    expect(locationHiddenWarnings(atCell, 'auto')).toBe(0);
    expect(locationHiddenWarnings(atCell, 'off')).toBe(0);
  });

  it('物品在顶层盒：相对为盒名，完整包含格位与盒名', () => {
    expect(locationOf(inTopBox, 'auto')).toBe('文件盒');
    expect(locationOf(inTopBox, 'relative')).toBe('文件盒');
    expect(locationOf(inTopBox, 'full')).toBe(`${room}·${cabinet}·${cell}·文件盒`);
    expect(locationOf(inTopBox, 'off')).toBeNull();
  });

  it('物品在子盒：相对从最外层盒开始，完整包含盒链；子盒不能作根', () => {
    expect(locationOf(inChildBox, 'auto')).toBe('文件盒·分层盒');
    expect(locationOf(inChildBox, 'relative')).toBe('文件盒·分层盒');
    expect(locationOf(inChildBox, 'full')).toBe(`${room}·${cabinet}·${cell}·文件盒·分层盒`);
  });

  it('物品自身名称与子盒自身名称不进入物品路径', () => {
    const location = locationOf(inChildBox, 'full') ?? '';
    expect(location).toContain('分层盒');
    expect(location).not.toContain('子盒物品');
    expect(location.split('·').at(-1)).toBe('分层盒');
  });

  it('收纳盒标签：完整为祖先路径，相对为所属顶层盒；子盒路径不含自身名称', () => {
    const fullTop = `${room}·${cabinet}·${cell}`;
    expect(locationOf(topContainer, 'auto', containerTemplate)).toBe(fullTop);
    expect(locationOf(topContainer, 'relative', containerTemplate)).toBe(fullTop);
    expect(locationOf(topContainer, 'full', containerTemplate)).toBe(fullTop);
    expect(locationOf(childContainer, 'auto', containerTemplate)).toBe('文件盒');
    expect(locationOf(childContainer, 'relative', containerTemplate)).toBe('文件盒');
    expect(locationOf(childContainer, 'full', containerTemplate)).toBe(`${fullTop}·文件盒`);
    expect(locationOf(childContainer, 'full', containerTemplate)).not.toContain('标签子盒');
    expect(locationOf(topContainer, 'full', containerTemplate)).not.toContain('顶层收纳盒');
  });

  it('无有效落位：位置为空；默认解析为不打印时不产生隐藏警告，显式完整/相对保留警告', () => {
    const pendingItem = entityRow({ roomName: room, cabinetName: cabinet, cellLabel: null });
    const pendingBoxItem = entityRow({
      roomName: room,
      cabinetName: cabinet,
      cellLabel: null,
      containerId: 'container-top',
      containerName: '文件盒',
      containerChain: ['文件盒'],
    });
    const pendingContainer = entityRow({
      entityType: 'container',
      roomName: room,
      cabinetName: cabinet,
      cellLabel: null,
    });

    expect(locationOf(pendingItem, 'full')).toBeNull();
    expect(locationOf(pendingItem, 'relative')).toBeNull();
    expect(locationOf(pendingItem, 'auto')).toBeNull();
    expect(locationHiddenWarnings(pendingItem, 'auto')).toBe(0);
    expect(locationHiddenWarnings(pendingItem, 'full')).toBe(1);
    expect(locationHiddenWarnings(pendingItem, 'relative')).toBe(1);

    expect(locationOf(pendingBoxItem, 'auto')).toBeNull();
    expect(locationHiddenWarnings(pendingBoxItem, 'off')).toBe(0);
    expect(locationHiddenWarnings(pendingBoxItem, 'auto')).toBe(1);

    expect(locationOf(pendingContainer, 'auto', containerTemplate)).toBeNull();
    expect(locationHiddenWarnings(pendingContainer, 'auto', containerTemplate)).toBe(1);
    expect(locationHiddenWarnings(pendingContainer, 'off', containerTemplate)).toBe(0);
    expect(locationHiddenWarnings(pendingContainer, 'full', containerTemplate)).toBe(1);
  });

  it('实体行 locationShort 保持原写法（收盒名/格位，不随打印模式变化）', () => {
    expect(locationShortOf(atCell)).toBe(`${room} · ${cabinet} · ${cell}`);
    expect(locationShortOf(inTopBox)).toBe(`${room} · ${cabinet} · 文件盒`);
    expect(locationShortOf(inChildBox)).toBe(`${room} · ${cabinet} · 分层盒`);
    expect(locationShortOf(childContainer)).toBe(`${room} · ${cabinet} · ${cell}`);
  });

  it('缺字预检文本排除不打印的位置（off）', () => {
    expect(labelGlyphTextOf(entityFields(inTopBox, '测试家庭', itemSpec(), code, 'off').snapshot)).not.toContain(
      '文件盒',
    );
    expect(labelGlyphTextOf(entityFields(inTopBox, '测试家庭', itemSpec(), code, 'full').snapshot)).toContain(
      '文件盒',
    );
  });

  it('内容更新判定按所有可选模式重算，覆盖模式打印不误报', () => {
    for (const mode of ['auto', 'off', 'full', 'relative'] as const) {
      const previous = entityFieldsSnapshot(inTopBox, '测试家庭', itemSpec(), code, mode);
      expect(entityContentMatchesAnyLocationPrint(inTopBox, '测试家庭', itemSpec(), code, previous)).toBe(true);
    }
    const previous = entityFieldsSnapshot(inTopBox, '测试家庭', itemSpec(), code, 'auto');
    expect(
      entityContentMatchesAnyLocationPrint(
        inTopBox,
        '测试家庭',
        itemSpec(),
        code,
        { ...previous, name: '改名后的物品' },
      ),
    ).toBe(false);
  });
});
