/**
 * 批量移动对话框：房间 → 柜子 → 格位三级选择。
 *
 * 数据：`GET /locations/tree`（服务端格位 key 与容量展示值）；容量只提示不裁决（ADR-131）。
 * 约束：不在这里写位置——确认后由视图调用 `useBulkItemsMutation`；
 * 位置树为空或某级没有可选目标时禁用确认并说明原因，不静默选第一个。
 */
import { useEffect, useMemo, useState } from "react";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { Icon } from "../../../lib/icons";
import { useSceneLocationTreeQuery } from "../../../features/cabinet/scene/queries";
import styles from "../../../components/screens/AdminItems.module.css";

export interface BulkMoveDialogProps {
  open: boolean;
  /** 本次移动的物品数量（用于复述影响面）。 */
  count: number;
  onClose: () => void;
  onConfirm: (cellKey: string) => void;
  /** 批量请求进行中：禁用确认。 */
  pending?: boolean;
}

/** 批量/单件移动的位置选择对话框。 */
export function BulkMoveDialog({ open, count, onClose, onConfirm, pending = false }: BulkMoveDialogProps) {
  const tree = useSceneLocationTreeQuery(true);
  const [roomId, setRoomId] = useState("");
  const [cabinetId, setCabinetId] = useState("");
  const [cellKey, setCellKey] = useState("");

  // 打开时重置到第一个房间/柜子/格位；用户在选择过程中关掉再打开不应残留上次目标。
  useEffect(() => {
    if (!open) return;
    const firstRoom = tree.data?.rooms[0];
    setRoomId(firstRoom?.id ?? "");
    setCabinetId(firstRoom?.cabinets[0]?.id ?? "");
    setCellKey(firstRoom?.cabinets[0]?.cells[0]?.key ?? "");
  }, [open, tree.data]);

  const room = useMemo(
    () => tree.data?.rooms.find((entry) => entry.id === roomId) ?? null,
    [tree.data, roomId],
  );
  const cabinet = useMemo(
    () => room?.cabinets.find((entry) => entry.id === cabinetId) ?? null,
    [room, cabinetId],
  );
  const cell = useMemo(
    () => cabinet?.cells.find((entry) => entry.key === cellKey) ?? null,
    [cabinet, cellKey],
  );

  const emptyTree = !tree.isPending && !tree.isError && (tree.data?.rooms.length ?? 0) === 0;
  const noCell = cabinet !== null && cabinet.cells.length === 0;

  return (
    <DesktopDialog
      open={open}
      title="移动到…"
      subtitle={`已选 ${count} 件 · 移动只改位置并解除原收纳盒，库存与状态不变`}
      onClose={onClose}
      size="sm"
      testId="admin-items-move"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            data-testid="admin-dialog-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!cell || pending}
            onClick={() => {
              if (cell) onConfirm(cell.key);
            }}
            data-testid="admin-dialog-submit"
          >
            <Icon name="move" size={14} strokeWidth={1.9} />
            {pending ? "正在移动…" : `移动 ${count} 件`}
          </button>
        </>
      }
    >
      <div className="adm-form">
        {tree.isPending && <p className="adm-hint">正在加载位置树…</p>}
        {tree.isError && (
          <div className="adm-inline-error" role="alert">
            <span>位置树加载失败。</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void tree.refetch()}>
              重试
            </button>
          </div>
        )}
        {emptyTree && (
          <p className="adm-hint" data-testid="admin-items-move-empty">
            还没有可用的格位。柜子与格位由「柜子」视图维护；建好柜子后再回来选择位置。
          </p>
        )}
        {!tree.isPending && !tree.isError && !emptyTree && (
          <>
            <label className="adm-field">
              <span className={styles.fieldLabel}>房间</span>
              <select
                className="adm-field__control"
                value={roomId}
                onChange={(event) => {
                  const nextRoom = tree.data?.rooms.find((entry) => entry.id === event.target.value);
                  const nextCabinet = nextRoom?.cabinets[0];
                  setRoomId(event.target.value);
                  setCabinetId(nextCabinet?.id ?? "");
                  setCellKey(nextCabinet?.cells[0]?.key ?? "");
                }}
                data-testid="admin-items-move-room"
              >
                {tree.data?.rooms.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="adm-field">
              <span className={styles.fieldLabel}>柜子</span>
              <select
                className="adm-field__control"
                value={cabinetId}
                disabled={!room || room.cabinets.length === 0}
                onChange={(event) => {
                  const nextCabinet = room?.cabinets.find((entry) => entry.id === event.target.value);
                  setCabinetId(event.target.value);
                  setCellKey(nextCabinet?.cells[0]?.key ?? "");
                }}
                data-testid="admin-items-move-cabinet"
              >
                {room?.cabinets.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="adm-field">
              <span className={styles.fieldLabel}>格位</span>
              <select
                className="adm-field__control"
                value={cellKey}
                disabled={!cabinet || noCell}
                onChange={(event) => setCellKey(event.target.value)}
                data-testid="admin-items-move-cell"
              >
                {cabinet?.cells.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.label}（已用 {entry.capacity.usedPoints}/{entry.capacity.capacityPoints} 件位）
                  </option>
                ))}
              </select>
            </label>

            {cell && (
              <p className="adm-hint" data-testid="admin-items-move-summary">
                目标：{room?.name ?? "—"} / {cabinet?.name ?? "—"} / {cell.label}
                {cell.capacity.over > 0
                  ? `；当前已超出 ${cell.capacity.over} 件位（容量只提示，不阻止移动）`
                  : ""}
              </p>
            )}
            {noCell && <p className="adm-hint">该柜体还没有格位，请先在「柜子」视图补充结构。</p>}
          </>
        )}
      </div>
    </DesktopDialog>
  );
}
