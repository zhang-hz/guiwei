/**
 * 房间域契约测试（data-and-api §7.3）。
 *
 * 覆盖：房间写入/修改/列表字段对照、排序参数与边界。
 * 权威：`docs/architecture/implementation/data-and-api.md` §7.3；不变量 CT-01。
 */
import { describe, expect, it } from 'vitest';

import {
  ReorderRequest,
  Room,
  RoomIdParams,
  RoomListResponse,
  RoomPatchRequest,
  RoomResponse,
  RoomsQuery,
  RoomWriteRequest,
} from './rooms.js';
import { expectRejects, expectShapeKeys, parseSample } from './__fixtures__/contract-helpers.js';

/** 合法房间样例。 */
const roomSample = {
  id: 'room-1',
  name: '客厅',
  icon: 'sofa',
  color: null,
  sortOrder: 0,
  coverFileId: null,
  note: null,
  version: 1,
  createdAt: '2026-11-08T09:00:00Z',
  updatedAt: '2026-11-08T09:00:00Z',
};

describe('房间域字段对照', () => {
  it('请求/响应字段与文档一致', () => {
    expectShapeKeys(RoomWriteRequest, ['name', 'icon', 'color', 'sortOrder', 'coverFileId', 'note']);
    expectShapeKeys(RoomPatchRequest, ['name', 'icon', 'color', 'sortOrder', 'coverFileId', 'note']);
    expectShapeKeys(Room, [
      'name',
      'icon',
      'color',
      'sortOrder',
      'coverFileId',
      'note',
      'id',
      'version',
      'createdAt',
      'updatedAt',
    ]);
    expectShapeKeys(RoomListResponse, ['items']);
    expectShapeKeys(RoomResponse, ['room']);
    expectShapeKeys(RoomsQuery, ['trash']);
    expectShapeKeys(RoomIdParams, ['id']);
    expectShapeKeys(ReorderRequest, ['ids']);
  });
});

describe('房间域样例与边界', () => {
  it('房间 DTO 可解析', () => {
    parseSample(Room, roomSample);
    parseSample(Room, { ...roomSample, sortOrder: undefined });
    parseSample(RoomResponse, { room: roomSample });
    parseSample(RoomListResponse, { items: [roomSample] });
  });

  it('写入请求与 PATCH 边界', () => {
    parseSample(RoomWriteRequest, { name: '客厅' });
    expectRejects(RoomWriteRequest, [{ name: '' }, { name: 'x'.repeat(41) }, { note: 'x'.repeat(1001) }]);
    expectRejects(RoomPatchRequest, [{ sortOrder: 1.5 }]);
  });

  it('查询与重排边界', () => {
    expect(RoomsQuery.parse({})).toEqual({ trash: false });
    parseSample(RoomsQuery, { trash: '1' });
    expectRejects(ReorderRequest, [{ ids: [] }, { ids: Array(65).fill('id') }]);
  });
});
