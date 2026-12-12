/**
 * 空间页「模型」入口详情（房间 / 柜体）。
 *
 * 契约现实：空间没有模型实体。本面板先做能力检测，检测不到时明确说明缺口，
 * 只提供两条真实出口——查看柜体参数化 3D、为物品生成模型——不伪造模型预览。
 * 生成入口是纯客户端导航（`/import?from=spaces...`），不新增端点。
 */
import type { CabinetDTO, Room } from "@guiwei/shared";

import { Sheet } from "../../../components/layout/Sheet";
import { Button } from "../../../components/ui";
import { Icon } from "../../../lib/icons";
import {
  spaceModelCapability,
  spaceModelWriteReason,
  type SpaceModelTarget,
} from "../space-model";
import styles from "../../../components/screens/SpaceModelSheet.module.css";

/** 面板视图（纯展示，组件测试直接渲染）。 */
export function SpaceModelSheetView({
  target,
  capability,
  canWrite,
  online,
  onOpen3d,
  onGenerate,
}: {
  target: SpaceModelTarget;
  capability: ReturnType<typeof spaceModelCapability>;
  canWrite: boolean;
  online: boolean;
  /** 柜体目标才提供 3D 入口。 */
  onOpen3d: (() => void) | null;
  onGenerate: () => void;
}) {
  const writeReason = spaceModelWriteReason({ canWrite, online });

  return (
    <div className={styles.root} data-testid="spaces-model-sheet" data-state={capability.available ? "available" : "missing"}>
      <div className={styles.head}>
        <span className={styles.glyph} aria-hidden="true">
          <Icon name="cube" size={20} strokeWidth={1.8} />
        </span>
        <div>
          <div className={styles.title}>{target.name}</div>
          <div className={styles.subtitle}>
            {target.kind === "room" ? "房间 3D" : "柜体 3D"}
          </div>
        </div>
      </div>

      {capability.available ? (
        <div className={styles.panel} data-testid="spaces-model-available">
          <p className={styles.caption}>
            这个{target.kind === "room" ? "房间" : "柜子"}已绑定模型。
          </p>
        </div>
      ) : (
        <div className={styles.panel} data-testid="spaces-model-gap" role="status">
          <div className={styles.panelTitle}>
            {target.kind === "room" ? "房间没有单独的模型" : "柜子不用单独建模"}
          </div>
          <p className={styles.caption} data-testid="spaces-model-gap-reason">
            {target.kind === "room"
              ? "房间的样子由里面的柜子呈现；物品的 3D 模型在物品详情里查看或更换。"
              : "柜子会按你设定的结构生成 3D 场景，可以直接打开查看；物品的 3D 模型在物品详情里查看或更换。"}
          </p>
        </div>
      )}

      <div className={styles.sheetActions}>
        {onOpen3d && (
          <Button variant="ghost" onClick={onOpen3d} testId="spaces-model-open-3d">
            <Icon name="cube" size={15} strokeWidth={2} />
            查看柜体 3D
          </Button>
        )}
        <Button
          variant="primary"
          disabled={writeReason !== null}
          onClick={onGenerate}
          testId="spaces-model-generate"
        >
          <Icon name="sparkle" size={15} strokeWidth={2} />
          为物品生成模型
        </Button>
      </div>

      {writeReason && (
        <p className={styles.reason} data-testid="spaces-model-permission" role="status">
          {writeReason}
        </p>
      )}
    </div>
  );
}

/** 连接路由的空间模型面板。 */
export function SpaceModelSheet({
  open,
  target,
  cabinet,
  room,
  canWrite,
  online,
  onClose,
  onOpen3d,
  onGenerate,
}: {
  open: boolean;
  target: SpaceModelTarget | null;
  cabinet: CabinetDTO | null;
  room: Room | null;
  canWrite: boolean;
  online: boolean;
  onClose: () => void;
  onOpen3d: (cabinetId: string) => void;
  onGenerate: (target: SpaceModelTarget) => void;
}) {
  if (!open || !target) return null;
  const capability = spaceModelCapability(target, cabinet, room);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="空间模型"
      subtitle={`${target.kind === "room" ? "房间" : "柜体"} · ${target.name}`}
    >
      <SpaceModelSheetView
        target={target}
        capability={capability}
        canWrite={canWrite}
        online={online}
        onOpen3d={
          target.kind === "cabinet" ? () => onOpen3d(target.id) : null
        }
        onGenerate={() => onGenerate(target)}
      />
    </Sheet>
  );
}
