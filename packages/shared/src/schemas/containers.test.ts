/**
 * 格位与容器域契约测试（data-and-api §7.5）。
 *
 * 覆盖：容器创建/修改/移动/删除/叠放/详情字段对照与边界、删除策略与嵌套深度。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.5；placement-and-capacity §5、§8。
 */
import { describe, expect, it } from 'vitest';

import {
  CellDetailResponse,
  ContainerDeleteQuery,
  ContainerDeleteResponse,
  ContainerDetailResponse,
  ContainerIdParams,
  ContainerListResponse,
  ContainerMoveResponse,
  ContainerResponse,
  CreateContainerRequest,
  CreateContainerResponse,
  MoveContainerRequest,
  PatchContainerRequest,
  PlacementRequest,
  ReorderContainersRequest,
} from './containers.js';
import { cellSample, containerSample } from './__fixtures__/dto-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

describe('容器域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(CreateContainerRequest, [
      'kind',
      'name',
      'color',
      'parentContainerId',
      'placement',
      'capacityPoints',
      'compartments',
    ]);
    expectShapeKeys(CreateContainerResponse, ['container', 'cell']);
    expectShapeKeys(PatchContainerRequest, [
      'kind',
      'name',
      'color',
      'capacityPoints',
      'compartments',
      'sortOrder',
    ]);
    expectShapeKeys(ReorderContainersRequest, ['ids']);
    expectShapeKeys(PlacementRequest, ['layer', 'column', 'units']);
    expectShapeKeys(MoveContainerRequest, ['to']);
    expectShapeKeys(ContainerDeleteQuery, ['strategy']);
    expectShapeKeys(ContainerDeleteResponse, ['deletedContainerId', 'movedItems', 'movedContainers']);
    expectShapeKeys(ContainerMoveResponse, ['container', 'movedItems', 'movedContainers', 'cell']);
    expectShapeKeys(ContainerDetailResponse, ['container', 'children', 'items']);
    expectShapeKeys(CellDetailResponse, ['cell', 'containers']);
    expectShapeKeys(ContainerListResponse, ['items']);
    expectShapeKeys(ContainerResponse, ['container']);
    expectShapeKeys(ContainerIdParams, ['id']);
  });
});

describe('容器域样例与边界', () => {
  it('创建/修改/响应可解析', () => {
    parseSample(CreateContainerRequest, {
      kind: 'box',
      name: '文件盒',
      placement: { layer: 0, column: 0, units: 2 },
      capacityPoints: 8,
    });
    parseSample(CreateContainerResponse, { container: containerSample, cell: cellSample });
    parseSample(PatchContainerRequest, { kind: 'basket', name: '新名字', capacityPoints: null });
    parseSample(ContainerResponse, { container: containerSample });
    parseSample(ContainerListResponse, { items: [containerSample] });
    parseSample(CellDetailResponse, { cell: cellSample, containers: [containerSample] });
    parseSample(ContainerDetailResponse, {
      container: containerSample,
      children: [],
      items: [{ id: 'item-1', name: '抽纸', quantity: 17, unit: '包', thumbUrl: null }],
    });
  });

  it('创建边界：名称长度、容量范围、叠放单位', () => {
    expectRejects(CreateContainerRequest, [
      { kind: 'box', name: '' },
      { kind: 'box', name: '盒', capacityPoints: 1000 },
      { kind: 'box', name: '盒', placement: { layer: 0, column: 0, units: 5 } },
      { kind: 'crate', name: '盒' },
    ]);
  });

  it('修改边界：类型必须是共享枚举，名称/容量越界被拒绝', () => {
    expectRejects(PatchContainerRequest, [
      { kind: 'crate' },
      { name: '' },
      { capacityPoints: 1000 },
    ]);
  });

  it('移动/删除查询与响应', () => {
    parseSample(MoveContainerRequest, { to: { cellKey: cellSample.key } });
    parseSample(MoveContainerRequest, { to: { inbox: true } });
    expectRejects(MoveContainerRequest, [{ to: { containerId: 'x' } }]);
    expect(ContainerDeleteQuery.parse({})).toEqual({ strategy: 'move_to_parent' });
    parseSample(ContainerDeleteQuery, { strategy: 'inbox' });
    parseSample(ContainerMoveResponse, {
      container: containerSample,
      movedItems: 2,
      movedContainers: 0,
      cell: cellSample,
    });
  });

  it('整组重排 ids 边界与叠放坐标边界', () => {
    parseSample(ReorderContainersRequest, { ids: ['a', 'b'] });
    expectRejects(ReorderContainersRequest, [{ ids: [] }, { ids: Array(65).fill('a') }]);
    parseSample(PlacementRequest, { layer: 0, column: 1, units: 4 });
    expectRejects(PlacementRequest, [
      { layer: -1, column: 0, units: 1 },
      { layer: 0, column: 0, units: 0 },
    ]);
  });
});
