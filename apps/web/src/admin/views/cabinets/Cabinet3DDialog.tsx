/**
 * 柜内 3D 检视对话框（只读）。
 *
 * 复用共享 `CabinetScene`（props 驱动、无客户端 store）与 `adaptScene`：场景数据来自
 * `GET /cabinets/:id/scene?detail=full`，物品摘要只补充分类等展示字段。
 * 3D 场景与客户端页面共享同一份首屏静态代码，打开对话框不再请求渲染器 chunk。
 */
import { useEffect, useMemo, useState } from "react";

import { Icon } from "../../../lib/icons";
import { DesktopDialog } from "../../../components/desktop/Dialog";
import { PageState } from "../../../app/states/PageState";
import { adaptScene } from "../../../features/cabinet/scene/adapter";
import { CabinetScene } from "../../../three/Scene";
import {
  useCabinetItemsQuery,
  useCabinetSceneQuery,
} from "../../../features/cabinet/scene/queries";
import styles from "../../../components/screens/AdminCabinets.module.css";

/** 管理台外观档：读取 `<html data-mood>`（启动参数设置），缺省暖瓷。 */
function currentMood(): "porcelain" | "studio" | "dusk" {
  const value = document.documentElement.dataset.mood;
  return value === "studio" || value === "dusk" ? value : "porcelain";
}

/** 3D 检视属性。 */
export interface Cabinet3DDialogProps {
  cabinetId: string | null;
  cabinetName: string;
  onClose: () => void;
}

/** 柜内 3D 检视。 */
export function Cabinet3DDialog({ cabinetId, cabinetName, onClose }: Cabinet3DDialogProps) {
  const scene = useCabinetSceneQuery(cabinetId ?? undefined, "full");
  const items = useCabinetItemsQuery(cabinetId ?? undefined);
  const [doorsOpen, setDoorsOpen] = useState(true);
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [openContainers, setOpenContainers] = useState<string[]>([]);
  const [sceneReady, setSceneReady] = useState(false);
  const mood = useMemo(currentMood, []);

  // 切换柜体时重置瞬时交互态，避免把上一个柜体的选择/开门状态带进新场景。
  useEffect(() => {
    setSceneReady(false);
    setSelectedCell(null);
    setOpenContainers([]);
  }, [cabinetId]);

  const model = useMemo(() => {
    if (!scene.data) return null;
    return adaptScene({ scene: scene.data, summaries: items.data?.items ?? [] });
  }, [items.data, scene.data]);

  const toggleContainer = (id: string) => {
    setOpenContainers((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  const open = cabinetId !== null;

  return (
    <DesktopDialog
      open={open}
      size="xl"
      title={`${cabinetName || "柜子"} · 柜内 3D`}
      subtitle="只读检视：拖动旋转、滚轮缩放；数据来自柜体场景。"
      onClose={onClose}
      testId="admin-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setDoorsOpen((value) => !value)}
            data-testid="admin-cabinet-3d-doors"
          >
            <Icon name="door" size={14} strokeWidth={2} />
            {doorsOpen ? "关门" : "开门"}
          </button>
          <span className="adm-muted" data-testid="admin-cabinet-3d-selection">
            {selectedCell ? `已选格位 ${selectedCell}` : "点击 3D 中的格位或收纳盒查看"}
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            data-testid="admin-dialog-cancel"
          >
            关闭
          </button>
        </>
      }
    >
      <div className="cab-3d-dialog" data-testid="admin-cabinet-3d">
        {scene.isPending && <PageState state="loading" title="正在加载柜体场景…" />}
        {scene.isError && (
          <PageState
            state="error"
            error={scene.error}
            title="柜体场景加载失败"
            actionLabel="重试"
            onAction={() => void scene.refetch()}
          />
        )}
        {model && (
          <div
            className={`cab-3d-stage cabinet-canvas ${styles.stage}`}
            data-testid="admin-cabinet-3d-stage"
            data-state={sceneReady ? "ready" : "loading"}
          >
            {!sceneReady && <p className={`cab-3d-stage__loading ${styles.stageLoading}`}>正在准备 3D 场景…</p>}
            <CabinetScene
              cabinet={model.cabinet}
              cells={model.cells}
              items={model.items}
              containers={model.containers}
              mood={mood}
              doorsOpen={doorsOpen}
              selectedCellKey={selectedCell}
              focusItemId={null}
              openDrawerKey={null}
              openContainerIds={openContainers}
              onSelectCell={setSelectedCell}
              onSelectItem={() => undefined}
              onToggleContainer={toggleContainer}
              onFirstFrame={() => setSceneReady(true)}
            />
          </div>
        )}
        {model && (
          <p className={styles.stageFootnote}>
            {model.counts.cells} 个格位 · {model.counts.containers} 个收纳盒 ·{" "}
            {model.counts.items} 件物品；3D 视图只读，编辑请使用柜子或收纳盒视图。
          </p>
        )}
      </div>
    </DesktopDialog>
  );
}
