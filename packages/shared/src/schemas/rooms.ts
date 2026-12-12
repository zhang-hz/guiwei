/**
 * 房间域 DTO（data-and-api §7.3）。
 *
 * 职责：房间的创建、读取、修改、排序与删除契约；房间仅做空间分组，不参与容量计算。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §7.3（房间端点）、§6.4（If-Match）、
 * §6.5（排序与分页）；`docs/architecture/backend/placement-and-capacity.md` §4.1。
 *
 * 约束：房间删除要求房间为空（仍在使用的房间返回 409 `ROOM_NOT_EMPTY`，不静默级联）；
 * `PATCH /rooms/:id` 必须携带 `If-Match`；房间不支持回收站页面。
 */
import { z } from 'zod';

import '../zod-config.js';

import { BooleanQuery, Timestamp } from './common.js';

/** 房间查询参数；`trash=0` 只返回未删除房间（房间不支持回收站）。 */
export const RoomsQuery = z.strictObject({
  /** 是否查询回收站；房间无回收站，恒为 false（保留参数以统一列表接口形态）。 */
  trash: BooleanQuery.default(false),
});
/** {@link RoomsQuery} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomsQuery = z.infer<typeof RoomsQuery>;

/** 创建/整体写入房间请求。 */
export const RoomWriteRequest = z.strictObject({
  /** 房间名称（1–40 字符）。 */
  name: z.string().trim().min(1).max(40),
  /** 图标标识（≤40 字符，可空）。 */
  icon: z.string().max(40).nullable().optional(),
  /** 颜色标识（≤20 字符，可空）。 */
  color: z.string().max(20).nullable().optional(),
  /** 排序键（越小越靠前）。 */
  sortOrder: z.number().int().optional(),
  /** 封面文件 id（可空）。 */
  coverFileId: z.string().nullable().optional(),
  /** 备注（≤1000 字符，可空）。 */
  note: z.string().max(1000).nullable().optional(),
});
/** {@link RoomWriteRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomWriteRequest = z.infer<typeof RoomWriteRequest>;

/** 房间 DTO（`sortOrder` 在响应中可缺省，其余写入字段按请求形状返回）。 */
export const Room = RoomWriteRequest.partial({ sortOrder: true }).extend({
  /** 房间 id。 */
  id: z.string(),
  /** 乐观锁版本（PATCH/DELETE 的 If-Match 依据）。 */
  version: z.number().int(),
  /** 创建时间（UTC）。 */
  createdAt: Timestamp,
  /** 更新时间（UTC）。 */
  updatedAt: Timestamp,
});
/** {@link Room} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type Room = z.infer<typeof Room>;

/** 房间列表响应（按 `sortOrder` 排序）。 */
export const RoomListResponse = z.object({
  /** 房间条目。 */
  items: z.array(Room),
});
/** {@link RoomListResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomListResponse = z.infer<typeof RoomListResponse>;

/** 单个房间响应。 */
export const RoomResponse = z.object({
  /** 房间。 */
  room: Room,
});
/** {@link RoomResponse} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomResponse = z.infer<typeof RoomResponse>;

/** 房间 id 路径参数。 */
export const RoomIdParams = z.strictObject({
  /** 房间 id。 */
  id: z.string(),
});
/** {@link RoomIdParams} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomIdParams = z.infer<typeof RoomIdParams>;

/**
 * 整组重排请求（房间排序使用；`ids` 必须与当前家庭房间集合完全一致）。
 *
 * @remarks `ids` 是「全量顺序」而非增量补丁：缺失元素、重复 id 或非本家庭 id 均无法仅靠 schema 判定，
 * 由服务端与当前家庭房间集合比对；不一致返回 409 `CONFLICT`（不泄露其他家庭资源信息）。
 * schema 只做形状校验（数组 1–64、元素为字符串），语义冲突不降级为 422。
 */
export const ReorderRequest = z.strictObject({
  /** 新的顺序：id 数组（1–64 个；须覆盖当前家庭房间集合且不重复）。 */
  ids: z.array(z.string()).min(1).max(64),
});
/** {@link ReorderRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type ReorderRequest = z.infer<typeof ReorderRequest>;

/** PATCH 房间请求（`If-Match` 必填；字段同写入请求但全部可选）。 */
export const RoomPatchRequest = RoomWriteRequest.partial();
/** {@link RoomPatchRequest} 的 TypeScript 类型（由 Zod schema 推导）。 */
export type RoomPatchRequest = z.infer<typeof RoomPatchRequest>;
