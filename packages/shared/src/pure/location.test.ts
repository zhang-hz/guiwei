/**
 * 位置文案与待归位派生测试。
 *
 * 覆盖：格位标签、路径拼接、物品放置状态派生（直接格位 / 顶层容器 / 子容器 / 待归位）。
 * 权威：domain-model §5.3；data-and-api §7.6/§7.9；需求 FR-205 / FR-203。
 */
import { describe, expect, it } from 'vitest';

import {
  deriveItemPlacement,
  formatCellLabel,
  formatLocationPath,
  type PlacementContainerNode,
} from './location.js';

describe('formatCellLabel', () => {
  it('单分区单格层板省略分区前缀与格后缀', () => {
    expect(
      formatCellLabel({
        kind: 'shelf',
        sectionIndex: 0,
        sectionCount: 1,
        rowIndex: 1,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('第 2 层');
  });

  it('两格行使用左/右，三格行使用左/中/右', () => {
    const base = {
      kind: 'shelf' as const,
      sectionIndex: 0,
      sectionCount: 1,
      rowIndex: 0,
      slotCount: 2,
    };
    expect(formatCellLabel({ ...base, slotIndex: 0 })).toBe('第 1 层 · 左');
    expect(formatCellLabel({ ...base, slotIndex: 1 })).toBe('第 1 层 · 右');
    expect(
      formatCellLabel({ ...base, slotCount: 3, rowIndex: 1, slotIndex: 2 }),
    ).toBe('第 2 层 · 右');
    expect(
      formatCellLabel({ ...base, slotCount: 4, slotIndex: 3 }),
    ).toBe('第 1 层 · 第 4 格');
  });

  it('多分区带左区/中区/右区前缀', () => {
    expect(
      formatCellLabel({
        kind: 'shelf',
        sectionIndex: 2,
        sectionCount: 3,
        rowIndex: 0,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('右区 · 第 1 层');
    expect(
      formatCellLabel({
        kind: 'shelf',
        sectionIndex: 1,
        sectionCount: 2,
        rowIndex: 0,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('右区 · 第 1 层');
    expect(
      formatCellLabel({
        kind: 'shelf',
        sectionIndex: 3,
        sectionCount: 4,
        rowIndex: 0,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('第 4 区 · 第 1 层');
  });

  it('抽屉与挂衣区使用专属标签', () => {
    expect(
      formatCellLabel({
        kind: 'drawer',
        sectionIndex: 0,
        sectionCount: 1,
        rowIndex: 2,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('抽屉 3');
    expect(
      formatCellLabel({
        kind: 'hanging',
        sectionIndex: 0,
        sectionCount: 1,
        rowIndex: 3,
        slotIndex: 0,
        slotCount: 1,
      }),
    ).toBe('挂衣区');
  });
});

describe('formatLocationPath', () => {
  it('按房间 · 柜子 · 格位 · 容器链拼接', () => {
    expect(
      formatLocationPath({
        roomName: '书房',
        cabinetName: '抽屉柜 2',
        cellLabel: '第 2 层 · 左',
        containerNames: ['文件盒', '分隔小盒'],
      }),
    ).toBe('书房 · 抽屉柜 2 · 第 2 层 · 左 · 文件盒 · 分隔小盒');
  });

  it('缺失片段跳过、空容器链安全', () => {
    expect(formatLocationPath({ cabinetName: '衣柜' })).toBe('衣柜');
    expect(
      formatLocationPath({ roomName: null, cabinetName: '衣柜', cellLabel: null, containerNames: [] }),
    ).toBe('衣柜');
    expect(formatLocationPath({})).toBe('');
  });

  it('待归位固定返回「待归位」，不拼上下文', () => {
    expect(
      formatLocationPath({
        roomName: '客厅',
        cabinetName: '电视柜',
        inbox: true,
      }),
    ).toBe('待归位');
  });
});

describe('deriveItemPlacement', () => {
  const topContainer: PlacementContainerNode = {
    id: 'box-1',
    cellKey: 'cab-0193a1f2-s0:r0:c0',
    parentContainerId: null,
  };
  const childContainer: PlacementContainerNode = {
    id: 'box-child',
    cellKey: null,
    parentContainerId: 'box-1',
  };

  it('直接位于格位：anchor = cell', () => {
    expect(
      deriveItemPlacement({ cellKey: 'cab-0193a1f2-s0:r0:c0', containerId: null, containerChain: [] }),
    ).toEqual({
      state: 'placed',
      anchor: 'cell',
      resolvedCellKey: 'cab-0193a1f2-s0:r0:c0',
      containerDepth: null,
    });
  });

  it('位于落在格位上的顶层容器：anchor = root_container', () => {
    expect(
      deriveItemPlacement({
        cellKey: null,
        containerId: 'box-1',
        containerChain: [topContainer],
      }),
    ).toEqual({
      state: 'placed',
      anchor: 'root_container',
      resolvedCellKey: 'cab-0193a1f2-s0:r0:c0',
      containerDepth: 0,
    });
  });

  it('位于子容器：由父容器格位推导', () => {
    expect(
      deriveItemPlacement({
        cellKey: null,
        containerId: 'box-child',
        containerChain: [childContainer, topContainer],
      }),
    ).toEqual({
      state: 'placed',
      anchor: 'root_container',
      resolvedCellKey: 'cab-0193a1f2-s0:r0:c0',
      containerDepth: 1,
    });
  });

  it('无格位也无容器：待归位', () => {
    expect(
      deriveItemPlacement({ cellKey: null, containerId: null, containerChain: [] }),
    ).toEqual({ state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: null });
  });

  it('容器链缺失节点：安全兜底为待归位', () => {
    expect(
      deriveItemPlacement({ cellKey: null, containerId: 'missing', containerChain: [] }),
    ).toEqual({ state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: null });
    expect(
      deriveItemPlacement({
        cellKey: null,
        containerId: 'box-child',
        containerChain: [childContainer],
      }),
    ).toEqual({ state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: 1 });
  });

  it('容器链根无格位：待归位（顶层容器 depth=0）', () => {
    const inboxContainer: PlacementContainerNode = {
      id: 'box-inbox',
      cellKey: null,
      parentContainerId: null,
    };
    expect(
      deriveItemPlacement({
        cellKey: null,
        containerId: 'box-inbox',
        containerChain: [inboxContainer],
      }),
    ).toEqual({ state: 'inbox', anchor: null, resolvedCellKey: null, containerDepth: 0 });
  });
});
