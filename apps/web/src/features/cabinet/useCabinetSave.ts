import { useCallback } from "react";
import type { Cabinet } from "../../data/model";
import { generateCells } from "../../data/model";
import { useApp } from "../../store";
import { cabinetFromForm, validateCabinetForm, type CabinetFormState } from "./model";

export interface SaveCabinetResult {
  ok: boolean;
  errors: string[];
  cabinet?: Cabinet;
  /** 编辑结构时被移动回第一个格位的物品数量 */
  movedItems: number;
}

/**
 * 柜子保存操作：手机端与 PC 管理台共用。
 * 负责校验、生成结构、更新/新增柜子，以及编辑结构后的物品迁移。
 */
export function useCabinetSave() {
  const items = useApp((state) => state.items);
  const addCabinet = useApp((state) => state.addCabinet);
  const updateCabinet = useApp((state) => state.updateCabinet);
  const updateItem = useApp((state) => state.updateItem);

  return useCallback(
    (state: CabinetFormState, editing?: Cabinet): SaveCabinetResult => {
      const errors = validateCabinetForm(state);
      if (errors.length > 0) return { ok: false, errors, movedItems: 0 };

      const cabinet = cabinetFromForm(state, editing);
      if (!editing) {
        addCabinet(cabinet);
        return { ok: true, errors: [], cabinet, movedItems: 0 };
      }

      updateCabinet(cabinet);
      const validKeys = new Set(
        generateCells(cabinet.id, cabinet.structure).map((cell) => cell.key),
      );
      const orphan = items.filter(
        (item) => item.cabinetId === cabinet.id && !validKeys.has(item.cellKey),
      );
      const firstCell = generateCells(cabinet.id, cabinet.structure)[0];
      if (firstCell) {
        for (const item of orphan) {
          updateItem(item.id, { cellKey: firstCell.key, containerId: undefined });
        }
      }
      return { ok: true, errors: [], cabinet, movedItems: orphan.length };
    },
    [addCabinet, items, updateCabinet, updateItem],
  );
}
