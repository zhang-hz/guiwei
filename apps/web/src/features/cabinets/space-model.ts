/**
 * 空间模型能力检测（房间 / 柜体 → 模型入口）。
 *
 * 契约现状：`ModelEntry` 没有房间/柜体归属字段，`CabinetDTO` / `RoomDTO` 也没有模型字段；
 * 柜体的 3D 展示来自 `GET /cabinets/:id/scene` 的结构参数化渲染，不是可编辑模型。
 * 因此入口不伪造「查看模型」：能检测到扩展字段时展示模型，否则给出明确的能力缺口说明，
 * 并引导到已有的两条真实出口（柜体 3D、物品模型生成）。
 *
 * 检测放在运行时而不是编译期常量：服务端一旦在 DTO 上补 `model`，本入口无需改页面即可启用。
 */
import type { CabinetDTO, Room } from "@guiwei/shared";

/** 空间模型引用（与 `ModelEntry.model` 的最小可用字段对齐）。 */
export interface SpaceModelRef {
  modelId: string;
  revision: number;
}

/** 入口目标。 */
export interface SpaceModelTarget {
  kind: "room" | "cabinet";
  id: string;
  name: string;
}

/** 能力检测结果。 */
export type SpaceModelCapability =
  | { available: true; model: SpaceModelRef }
  | { available: false; reason: string };

/** 从 DTO 的扩展字段读取模型引用；没有或形状不合法时返回 null。 */
export function spaceModelRef(
  dto: CabinetDTO | Room | null | undefined,
): SpaceModelRef | null {
  if (!dto) return null;
  const raw = (dto as CabinetDTO & { model?: unknown }).model;
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record["modelId"] !== "string" || record["modelId"].length === 0) return null;
  if (typeof record["revision"] !== "number" || !Number.isFinite(record["revision"])) return null;
  return { modelId: record["modelId"], revision: Math.round(record["revision"]) };
}

/** 目标 → 能力；只读取目标自身的模型扩展字段。 */
export function spaceModelCapability(
  target: SpaceModelTarget,
  cabinet: CabinetDTO | null | undefined,
  room: Room | null | undefined = null,
): SpaceModelCapability {
  const dto = target.kind === "cabinet" ? cabinet : room;
  const model = spaceModelRef(dto);
  if (model) return { available: true, model };
  return {
    available: false,
    reason:
      target.kind === "room"
        ? "房间没有单独的模型；房间的样子由里面的柜子呈现。"
        : "柜子会按你设定的结构生成 3D 场景，不需要单独建模。",
  };
}

/** 生成入口链接：带上空间来源，生成页只预填说明，不预填柜体/房间名称。 */
export function spaceModelGenerateHref(target: SpaceModelTarget): string {
  const params = new URLSearchParams({ source: "spaces" });
  if (target.kind === "room") params.set("room", target.id);
  else params.set("cabinet", target.id);
  return `/import?${params.toString()}`;
}

/** 生成模型不可用的原因（可用时返回 null）。 */
export function spaceModelWriteReason(input: {
  canWrite: boolean;
  online: boolean;
}): string | null {
  if (!input.canWrite) return "你是只读成员，不能生成模型。";
  if (!input.online) return "当前离线：生成模型需要联网。";
  return null;
}
