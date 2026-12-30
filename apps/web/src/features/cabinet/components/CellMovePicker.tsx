/**
 * 收纳盒移动目标选择：房间 → 柜子 → 格位（服务端位置树为唯一来源）。
 *
 * 与通用位置选择器的差异：
 * - 格位 key 直接来自 `GET /locations/tree`（含柜体短 id），可直接用于容器移动请求；
 * - 容量只展示：目标格位超出配置时给出提示，但不阻止选择（ADR-131）；
 * - 只移动容器本身，不在这里选择子容器/物品。
 *
 * 视觉：行使用共享 `ListRow` + `RowButton`，空态使用共享 `StatePanel`，
 * 返回动作使用共享 `Button`；不声明私有视觉类。
 */
import { useEffect, useState } from "react";
import type { LocationTreeResponse } from "@guiwei/shared";
import { containerUnits } from "@guiwei/shared/pure";

import { Icon } from "../../../lib/icons";
import { ListRow, Stack, StatePanel } from "../../../components/layout";
import { Sheet } from "../../../components/layout/Sheet";
import { Button, RowButton } from "../../../components/ui";
import type { SceneContainer } from "../scene/adapter";
import { projectedCapacityText } from "../scene/view-model";

type Step = "room" | "cabinet" | "cell";

/** 移动选择器；`onSelect` 收到目标格位的完整服务端 key。 */
export function CellMovePicker({
  open,
  onClose,
  tree,
  currentCellKey,
  movingContainer,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  tree: LocationTreeResponse | undefined;
  currentCellKey: string | null;
  movingContainer: SceneContainer | undefined;
  onSelect: (cellKey: string) => void;
}) {
  const [step, setStep] = useState<Step>("room");
  const [roomId, setRoomId] = useState("");
  const [cabinetId, setCabinetId] = useState("");

  useEffect(() => {
    if (!open || !tree) return;
    const currentRoom = tree.rooms.find((room) =>
      room.cabinets.some((cabinet) =>
        cabinet.cells.some((cell) => cell.key === currentCellKey),
      ),
    );
    const currentCabinet = tree.rooms
      .flatMap((room) => room.cabinets)
      .find((cabinet) => cabinet.cells.some((cell) => cell.key === currentCellKey));
    setRoomId(currentRoom?.id ?? tree.rooms[0]?.id ?? "");
    setCabinetId(currentCabinet?.id ?? currentRoom?.cabinets[0]?.id ?? "");
    // 常见操作是「在同一柜子内换格位」，直接从格位步开始；需要跨柜体时再用「返回上一步」。
    setStep(currentCabinet ? "cell" : "room");
  }, [open, tree, currentCellKey]);

  const room = tree?.rooms.find((entry) => entry.id === roomId);
  const cabinet = room?.cabinets.find((entry) => entry.id === cabinetId);
  const movingUnits = movingContainer ? containerUnits(movingContainer) : 1;

  const pickRoom = (id: string) => {
    setRoomId(id);
    const first = tree?.rooms.find((entry) => entry.id === id)?.cabinets[0];
    setCabinetId(first?.id ?? "");
    setStep("cabinet");
  };

  const pickCabinet = (id: string) => {
    setCabinetId(id);
    setStep("cell");
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={step === "room" ? "选择房间" : step === "cabinet" ? "选择柜子" : "选择格位"}
      subtitle="把整个收纳盒（含内部物品）移到目标格位"
    >
      <Stack gap="group" data-testid="cabinet-move-picker">
        <Stack
          direction="horizontal"
          gap="tight"
          wrap
          align="center"
          className="t-caption t-tertiary"
        >
          <span>{room?.name ?? "选择房间"}</span>
          <Icon name="chevronRight" size={11} strokeWidth={2.2} />
          <span>{cabinet?.name ?? "选择柜子"}</span>
          <Icon name="chevronRight" size={11} strokeWidth={2.2} />
          <span>选择格位</span>
        </Stack>

        {step !== "room" && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setStep(step === "cell" ? "cabinet" : "room")}
          >
            返回上一步
          </Button>
        )}

        {step === "room" && (tree?.rooms.length ?? 0) === 0 && (
          <StatePanel
            kind="empty"
            icon="pin"
            title="位置还没有加载出来，稍后再试"
            testId="cabinet-move-picker-empty"
          />
        )}

        {step === "room" && (tree?.rooms.length ?? 0) > 0 && (
          <div className="list-group">
            {tree?.rooms.map((entry) => (
              <ListRow
                key={entry.id}
                leading={
                  <span className="list-row__icon" aria-hidden="true">
                    <Icon name="door" size={16} strokeWidth={1.9} />
                  </span>
                }
                trailing={
                  <span className="list-row__chevron" aria-hidden="true">
                    <Icon name="chevronRight" size={16} strokeWidth={2} />
                  </span>
                }
              >
                <RowButton layout="stack" onClick={() => pickRoom(entry.id)}>
                  <span className="list-row__title">{entry.name}</span>
                  <span className="list-row__caption">{entry.cabinets.length} 个柜子</span>
                </RowButton>
              </ListRow>
            ))}
          </div>
        )}

        {step === "cabinet" && (
          <div className="list-group">
            {room?.cabinets.map((entry) => (
              <ListRow
                key={entry.id}
                leading={
                  <span className="list-row__icon" aria-hidden="true">
                    <Icon name="box" size={16} strokeWidth={1.9} />
                  </span>
                }
                trailing={
                  <span className="list-row__chevron" aria-hidden="true">
                    <Icon name="chevronRight" size={16} strokeWidth={2} />
                  </span>
                }
              >
                <RowButton layout="stack" onClick={() => pickCabinet(entry.id)}>
                  <span className="list-row__title">{entry.name}</span>
                  <span className="list-row__caption">{entry.cells.length} 个格位</span>
                </RowButton>
              </ListRow>
            ))}
          </div>
        )}

        {step === "cell" && (
          <div className="list-group">
            {cabinet?.cells.map((cell) => {
              const projected = projectedCapacityText(cell.capacity, movingUnits);
              const over = projected.over > 0;
              const current = cell.key === currentCellKey;
              return (
                <ListRow
                  key={cell.key}
                  leading={
                    <span className="list-row__icon" aria-hidden="true">
                      <Icon
                        name={
                          cell.kind === "drawer"
                            ? "drawer"
                            : cell.kind === "hanging"
                              ? "door"
                              : "layers"
                        }
                        size={16}
                        strokeWidth={1.9}
                      />
                    </span>
                  }
                  trailing={
                    <span className="list-row__chevron" aria-hidden="true">
                      <Icon name="chevronRight" size={16} strokeWidth={2} />
                    </span>
                  }
                >
                  <RowButton
                    layout="stack"
                    testId={`cabinet-move-cell-${cell.key}`}
                    onClick={() => onSelect(cell.key)}
                  >
                    <span className="list-row__title">
                      {cell.label}
                      {current ? " · 当前位置" : ""}
                    </span>
                    <span className="list-row__caption">
                      移动后 {projected.text}
                      {over ? ` · 会超出 ${projected.over} 件位` : ""}
                    </span>
                  </RowButton>
                </ListRow>
              );
            })}
          </div>
        )}
      </Stack>
    </Sheet>
  );
}
