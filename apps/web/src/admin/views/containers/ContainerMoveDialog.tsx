/**
 * 收纳盒整体移动对话框。
 *
 * 复用位置树查询（`useSceneLocationTreeQuery`）与 canonical 移动 mutation
 * （`features/cabinet/mutations.useMoveContainerMutation`）：
 * 整个收纳盒（含子盒与内部物品）移动到目标格位或待归位，容量只提示不阻止。
 * 位置树数据由服务端聚合；本对话框只提供桌面三列选择器的 UI，
 * 与客户端 `MoveItemSheet`/`BulkMoveDialog` 共享数据查询，不复用页面壳层（复用逻辑不复用页面）。
 * 视图不做房间→柜体→格位的路径推导。
 */
import { useMemo, useState } from "react";
import type { ContainerDTO } from "@guiwei/shared";

import { DesktopDialog } from "../../../components/desktop/Dialog";
import { PageState } from "../../../app/states/PageState";
import { useSceneLocationTreeQuery } from "../../../features/cabinet/scene/queries";
import { useMoveContainerMutation } from "../../../features/cabinet/mutations";
import { describeAdminError } from "../../../features/admin/model";
import styles from "../../../components/screens/AdminContainers.module.css";

/** 移动目标：格位或待归位。 */
export type ContainerMoveTarget = { cellKey: string } | { inbox: true };

/** 对话框属性。 */
export interface ContainerMoveDialogProps {
  /** 打开即代表有选中收纳盒；由视图按需挂载。 */
  container: ContainerDTO;
  onClose: () => void;
  onMoved: (message: string) => void;
}

/** 收纳盒整体移动对话框。 */
export function ContainerMoveDialog({ container, onClose, onMoved }: ContainerMoveDialogProps) {
  const tree = useSceneLocationTreeQuery(true);
  const move = useMoveContainerMutation(container.cabinetId);
  const [target, setTarget] = useState<ContainerMoveTarget | null>(null);
  const [roomId, setRoomId] = useState("");
  const [cabinetId, setCabinetId] = useState("");
  const [cellKey, setCellKey] = useState("");
  const [error, setError] = useState<string | null>(null);

  const rooms = tree.data?.rooms ?? [];
  const cabinets = useMemo(
    () => rooms.find((room) => room.id === roomId)?.cabinets ?? [],
    [rooms, roomId],
  );
  const cells = useMemo(
    () => cabinets.find((cabinet) => cabinet.id === cabinetId)?.cells ?? [],
    [cabinets, cabinetId],
  );
  const pickedCell = useMemo(
    () => cells.find((cell) => cell.key === cellKey) ?? null,
    [cells, cellKey],
  );

  const reset = () => {
    setTarget(null);
    setRoomId("");
    setCabinetId("");
    setCellKey("");
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const submit = () => {
    if (!target) {
      setError("请选择目标格位或「移动到待归位」。");
      return;
    }
    setError(null);
    move.mutate(
      {
        containerId: container.id,
        version: container.version,
        input: { to: target },
      },
      {
        onSuccess: (result) => {
          const destination =
            "inbox" in target
              ? "待归位"
              : pickedCell
                ? `${rooms.find((room) => room.id === roomId)?.name ?? ""} · ${
                    cabinets.find((cabinet) => cabinet.id === cabinetId)?.name ?? ""
                  } · ${pickedCell.label}`
                : target.cellKey;
          onMoved(
            `已移动「${container.name}」到 ${destination}：随行 ${result.movedItems} 件物品、${result.movedContainers} 个子盒。` +
              (result.cell?.capacity.over
                ? ` 目标格位已超出 ${result.cell.capacity.over} 件位（容量只提示，不阻止移动）。`
                : ""),
          );
          close();
        },
        onError: (cause) => setError(describeAdminError(cause)),
      },
    );
  };

  return (
    <DesktopDialog
      open
      size="md"
      title={`移动「${container.name}」`}
      subtitle="整个收纳盒（含子盒与内部物品）一起移动；容量只提示，不阻止移动。"
      onClose={close}
      testId="admin-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={close}
            data-testid="admin-dialog-cancel"
          >
            取消
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={submit}
            disabled={move.isPending || !target}
            data-testid="admin-dialog-submit"
          >
            {move.isPending ? "正在移动…" : "确认移动"}
          </button>
        </>
      }
    >
      <div className="con-move" data-testid="admin-container-move-dialog">
        {tree.isPending && <PageState state="loading" title="正在加载位置树…" />}
        {tree.isError && (
          <PageState
            state="error"
            error={tree.error}
            title="位置树加载失败"
            actionLabel="重试"
            onAction={() => void tree.refetch()}
          />
        )}

        {tree.data && (
          <>
            <div className="con-move__grid">
              <label className={`con-move__field ${styles.fieldLabel}`}>
                <span>房间</span>
                <select
                  value={roomId}
                  data-testid="admin-container-move-room"
                  onChange={(event) => {
                    setRoomId(event.target.value);
                    setCabinetId("");
                    setCellKey("");
                    setTarget(null);
                  }}
                >
                  <option value="">选择房间</option>
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`con-move__field ${styles.fieldLabel}`}>
                <span>柜子</span>
                <select
                  value={cabinetId}
                  disabled={cabinets.length === 0}
                  data-testid="admin-container-move-cabinet"
                  onChange={(event) => {
                    setCabinetId(event.target.value);
                    setCellKey("");
                    setTarget(null);
                  }}
                >
                  <option value="">选择柜子</option>
                  {cabinets.map((cabinet) => (
                    <option key={cabinet.id} value={cabinet.id}>
                      {cabinet.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={`con-move__field ${styles.fieldLabel}`}>
                <span>格位</span>
                <select
                  value={cellKey}
                  disabled={cells.length === 0}
                  data-testid="admin-container-move-cell"
                  onChange={(event) => {
                    setCellKey(event.target.value);
                    setTarget(
                      event.target.value ? { cellKey: event.target.value } : null,
                    );
                  }}
                >
                  <option value="">选择格位</option>
                  {cells.map((cell) => (
                    <option key={cell.key} value={cell.key}>
                      {cell.label}（{cell.itemCount} 件 · {cell.containerCount} 盒）
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {pickedCell && (
              <div className={`con-move__capacity ${styles.moveCapacity}`} data-testid="admin-container-move-capacity">
                <strong>目标格位容量</strong>
                <span>
                  {pickedCell.capacity.usedPoints}/{pickedCell.capacity.capacityPoints} 件位
                  {pickedCell.capacity.over > 0
                    ? ` · 已超出 ${pickedCell.capacity.over}（仅提示，不阻止移动）`
                    : ""}
                </span>
              </div>
            )}

            <button
              type="button"
              className="chip"
              aria-pressed={Boolean(target && "inbox" in target)}
              onClick={() => {
                setRoomId("");
                setCabinetId("");
                setCellKey("");
                setTarget({ inbox: true });
              }}
              data-testid="admin-container-move-inbox"
            >
              移动到待归位
            </button>
            <p className={styles.moveHint}>
              移动到待归位后，收纳盒与内部物品不再属于任何格位；30 天内可从回收站或待归位列表恢复。
            </p>
          </>
        )}

        {error && (
          <p className={styles.moveError} role="alert" data-testid="admin-feedback">
            {error}
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
