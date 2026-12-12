/**
 * 柜体布局归一：格位、收纳盒叠放与位置映射（纯数据）。
 *
 * 自 `three/Scene.tsx` 拆分；场景组合、状态与回调仍由 Scene 根组件编排，
 * 外部依赖统一经 `./shared` 门面引用。
 */
import * as Lib from "./shared";
import { PAD } from "./constants";
import { UNIT } from "./constants";

export interface LayoutCell extends Lib.Cell {
  cx: number;
  cy: number;
  cyTop: number;
  cyBottom: number;
  cw: number;
  ch: number;
}

export interface CabinetLayout {
  W: number;
  H: number;
  D: number;
  innerW: number;
  innerH: number;
  innerD: number;
  baseY: number;
  cells: LayoutCell[];
  cellByKey: Map<string, LayoutCell>;
}

export function buildLayout(cabinet: Lib.Cabinet, sourceCells?: Lib.Cell[]): CabinetLayout {
  const W = cabinet.dimsCm[0] / UNIT;
  const H = cabinet.dimsCm[1] / UNIT;
  const D = cabinet.dimsCm[2] / UNIT;
  const innerW = W - PAD * 2;
  const innerH = H - PAD * 2;
  const innerD = D - PAD * 2;
  const baseY = PAD;
  // 真实数据场景直接使用服务端格位（key 含柜体短 id 与稳定分区/行 id）；
  // 原型/离线场景没有服务端格位时才回退到本地确定性生成。
  const cells: LayoutCell[] = (sourceCells ?? Lib.generateCells(cabinet.id, cabinet.structure)).map((cell) => {
    const cw = cell.w * innerW;
    const ch = cell.h * innerH;
    const cx = -innerW / 2 + cell.x * innerW + cw / 2;
    const cyTop = baseY + (1 - cell.y) * innerH;
    return { ...cell, cx, cyTop, cyBottom: cyTop - ch, cy: cyTop - ch / 2, cw, ch };
  });
  return {
    W,
    H,
    D,
    innerW,
    innerH,
    innerD,
    baseY,
    cells,
    cellByKey: new Map(cells.map((cell) => [cell.key, cell])),
  };
}

/* ---------------- 基础几何 ---------------- */

