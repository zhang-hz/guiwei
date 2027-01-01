/**
 * 柜体与场景域契约测试（data-and-api §7.4）。
 *
 * 覆盖：柜体/场景/结构校验/位置树字段对照、结构复用、场景样例解析与查询边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.4；placement-and-capacity §7。
 */
import { describe, expect, it } from 'vitest';

import {
  CabinetDTO,
  CabinetIdParams,
  CabinetPatchRequest,
  CabinetsQuery,
  CabinetWriteRequest,
  CopyCabinetRequest,
  DeleteCabinetQuery,
  LocationTreeResponse,
  LocationsQuery,
  SceneQuery,
  SceneResponse,
  StructureApplyRequest,
  StructureApplyResponse,
  StructureValidateRequest,
  StructureValidateResponse,
} from './cabinets.js';
import { cabinetSample, cellSample, containerSample } from './__fixtures__/dto-samples.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法场景响应样例。 */
const sceneSample = {
  cabinet: {
    id: 'cab-1',
    name: '主衣柜',
    template: 'wardrobe',
    dimsCm: { w: 180, h: 220, d: 60 },
    structure: cabinetSample.structure,
    structureRevision: 1,
    generatorVersion: 1,
    version: 1,
    room: { id: 'room-1', name: '卧室' },
  },
  cells: [cellSample],
  containers: [containerSample],
  items: [
    {
      id: 'item-1',
      name: '抽纸',
      quantity: 17,
      unit: '包',
      cellKey: cellSample.key,
      containerId: null,
      status: 'stored',
      photos: [],
      model: {
        modelId: null,
        revisionDigest: null,
        manifestUrl: null,
        thumbUrl: null,
        resolvedStatus: null,
      },
    },
  ],
  counts: { items: 1, containers: 1, cells: 1, inboxItems: 0, inboxContainers: 0 },
  generatedAt: '2026-11-08T09:00:00Z',
};

describe('柜体域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(CabinetDTO, [
      'id',
      'roomId',
      'name',
      'template',
      'structure',
      'structureRevision',
      'generatorVersion',
      'version',
      'coverFileId',
      'sortOrder',
      'note',
      'deletedAt',
      'createdAt',
      'updatedAt',
    ]);
    expectShapeKeys(CabinetWriteRequest, ['roomId', 'name', 'template', 'structure', 'coverFileId', 'sortOrder', 'note']);
    expectShapeKeys(CabinetPatchRequest, ['name', 'roomId', 'sortOrder', 'coverFileId', 'note', 'template']);
    expectShapeKeys(SceneResponse, ['cabinet', 'cells', 'containers', 'items', 'counts', 'generatedAt']);
    expectShapeKeys(StructureValidateResponse, ['ok', 'errors', 'cells', 'impact', 'warnings', 'previewCells']);
    expectShapeKeys(StructureApplyResponse, ['cabinet', 'cells', 'migration']);
    expectShapeKeys(LocationTreeResponse, ['rooms', 'inbox']);
    expectShapeKeys(CabinetsQuery, ['roomId', 'trash']);
    expectShapeKeys(SceneQuery, ['detail']);
    expectShapeKeys(LocationsQuery, ['withContainers']);
    expectShapeKeys(DeleteCabinetQuery, ['strategy']);
    expectShapeKeys(CabinetIdParams, ['id']);
    expectShapeKeys(CopyCabinetRequest, ['name']);
    expectShapeKeys(StructureValidateRequest, ['structure', 'version']);
    expectShapeKeys(StructureApplyRequest, ['structure']);
  });
});

describe('柜体域样例与边界', () => {
  it('柜体 DTO 与场景响应可解析', () => {
    parseSample(CabinetDTO, cabinetSample);
    parseSample(SceneResponse, sceneSample);
    expectRejects(SceneResponse, [{ ...sceneSample, counts: {} }]);
  });

  it('结构校验/应用请求复用 CabinetStructure 校验', () => {
    parseSample(StructureValidateRequest, { structure: cabinetSample.structure, version: 1 });
    parseSample(StructureApplyRequest, { structure: cabinetSample.structure });
    expectRejects(StructureApplyRequest, [
      { structure: { ...cabinetSample.structure, schema: 'guiwei.cabinet/1' } },
    ]);
  });

  it('结构校验/应用响应可解析', () => {
    parseSample(StructureValidateResponse, {
      ok: true,
      errors: [],
      cells: { kept: 6, added: 2, removed: 1 },
      impact: { itemsMovedToInbox: 0, containersMovedToInbox: 1, itemsUnaffected: 5 },
      warnings: [{ code: 'STACK_STABILITY', cellKey: 'cab-1-s0:r0:c0', message: '可能不稳' }],
      previewCells: [{ key: 'cab-1-s0:r1:c0', x: 0, y: 0.5, w: 1, h: 0.5 }],
    });
    parseSample(StructureApplyResponse, {
      cabinet: { id: 'cab-1', structureRevision: 2, version: 3 },
      cells: [cellSample],
      migration: {
        kept: 6,
        added: 2,
        removed: 1,
        movedToInbox: 0,
        containersMovedToInbox: 1,
        reportRevision: 2,
        warnings: [],
      },
    });
  });

  it('位置树响应可解析', () => {
    const parsed = parseSample(LocationTreeResponse, {
      rooms: [
        {
          id: 'room-1',
          name: '卧室',
          sortOrder: 0,
          cabinets: [
            {
              id: 'cab-1',
              name: '主衣柜',
              template: 'wardrobe',
              structureRevision: 1,
              cells: [
                {
                  ...cellSample,
                  label: '第 1 层 · 左',
                  containers: [
                    {
                      id: 'box-1',
                      name: '文件盒',
                      depth: 0,
                      itemCount: 2,
                      children: [{ id: 'box-2', name: '文件盒内盒', depth: 1, itemCount: 1 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      inbox: { itemCount: 1, containerCount: 0 },
    });
    const containers = parsed.rooms[0]?.cabinets[0]?.cells[0]?.containers;
    expect(containers?.map((container) => container.name)).toEqual(['文件盒']);
    expect(containers?.[0]?.children).toEqual([
      { id: 'box-2', name: '文件盒内盒', depth: 1, itemCount: 1 },
    ]);
  });

  it('位置树顶层容器 children 缺省为空数组，保持旧响应可解析', () => {
    const parsed = parseSample(LocationTreeResponse, {
      rooms: [
        {
          id: 'room-1',
          name: '卧室',
          sortOrder: 0,
          cabinets: [
            {
              id: 'cab-1',
              name: '主衣柜',
              template: 'wardrobe',
              structureRevision: 1,
              cells: [
                {
                  ...cellSample,
                  label: '第 1 层 · 左',
                  containers: [{ id: 'box-1', name: '文件盒', depth: 0, itemCount: 2 }],
                },
              ],
            },
          ],
        },
      ],
      inbox: { itemCount: 0, containerCount: 0 },
    });
    expect(parsed.rooms[0]?.cabinets[0]?.cells[0]?.containers[0]?.children).toEqual([]);
  });

  it('查询参数缺省值与边界', () => {
    expect(SceneQuery.parse({})).toEqual({ detail: 'full' });
    expect(LocationsQuery.parse({})).toEqual({ withContainers: true });
    expectRejects(DeleteCabinetQuery, [{ strategy: 'delete_forever' }]);
    parseSample(DeleteCabinetQuery, { strategy: 'inbox' });
    expectRejects(CabinetWriteRequest, [{ roomId: 'room-1', name: '柜', template: 'wardrobe', note: 'x'.repeat(2001) }]);
  });
});
