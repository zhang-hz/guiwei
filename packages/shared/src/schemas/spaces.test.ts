/**
 * 空间共享 DTO 契约测试（格位与收纳盒，data-and-api §7.4–§7.5）。
 *
 * 覆盖：CellDTO/ContainerDTO 字段对照、容量只展示语义、容器查询互斥约束。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.4、§7.5；ADR-131。
 */
import { describe, it } from 'vitest';

import {
  CellDTO,
  CellKeyParams,
  ContainerDTO,
  ContainersQuery,
} from './spaces.js';
import { cellSample, containerSample } from './__fixtures__/dto-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

describe('空间共享 DTO 字段对照', () => {
  it('格位与容器字段与文档一致', () => {
    expectShapeKeys(CellDTO, [
      'key',
      'kind',
      'x',
      'y',
      'w',
      'h',
      'capacity',
      'itemCount',
      'containerCount',
      'structureRevision',
    ]);
    expectShapeKeys(ContainerDTO, [
      'id',
      'cabinetId',
      'cabinetName',
      'cellKey',
      'cellLabel',
      'parentContainerId',
      'kind',
      'name',
      'color',
      'capacity',
      'compartments',
      'placement',
      'depth',
      'version',
      'itemCount',
      'childCount',
      'deletedAt',
    ]);
    expectShapeKeys(ContainersQuery, ['cabinetId', 'inbox', 'trash']);
    expectShapeKeys(CellKeyParams, ['cellKey']);
  });
});

describe('空间共享 DTO 样例与边界', () => {
  it('格位/容器 DTO 可解析；容量 displayOnly 恒真', () => {
    parseSample(CellDTO, cellSample);
    parseSample(ContainerDTO, containerSample);
    expectRejects(CellDTO, [{ ...cellSample, capacity: { ...cellSample.capacity, displayOnly: false } }]);
    expectRejects(ContainerDTO, [{ ...containerSample, depth: 2 }]);
    expectRejects(ContainerDTO, [{ ...containerSample, kind: 'crate' }]);
  });

  it('待归位容器 cellKey 可为 null；容量可为 null', () => {
    parseSample(ContainerDTO, { ...containerSample, cellKey: null, capacity: null, depth: 0 });
  });

  it('容器查询 inbox 与 trash 互斥', () => {
    parseSample(ContainersQuery, { inbox: true });
    parseSample(ContainersQuery, { trash: true, cabinetId: 'cab-1' });
    expectRejects(ContainersQuery, [{ inbox: true, trash: true }]);
  });

  it('cellKey 路径参数必填', () => {
    parseSample(CellKeyParams, { cellKey: 'cab-0193a1f2-s0:r0:c0' });
    expectRejects(CellKeyParams, [{}]);
  });
});
