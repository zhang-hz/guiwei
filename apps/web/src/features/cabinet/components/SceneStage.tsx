/**
 * 柜体 3D 舞台：场景、状态条与底部 HUD。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 顶部导航行由脚手架（共享 NavBar）提供；本组件只渲染导航之下的 3D 舞台、
 * 状态条与底部 HUD，舞台不滚动，因此控件不会随内容滚走。
 *
 * 视觉：舞台背景/HUD/加载与冻结层在 `components/surfaces/cabinet/CabinetScreen.module.css`；
 * 舞台铺满与 HUD 定位（布局）在 `styles/cabinet.css`。
 */
import { CabinetScene } from "../../../three/Scene";
import { Button } from "../../../components/ui";
import styles from "../../../components/surfaces/cabinet/CabinetScreen.module.css";
import { IsoCabinet, variantForCabinet } from "../../../components/IsoCabinet";
import { Icon } from "../../../lib/icons";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function SceneStage({ state }: { state: CabinetScreenState }) {
  const {
    still,
    mood,
    doorsOpen,
    cabinet,
    room,
    cells,
    cabinetItems,
    containers,
    canWrite,
    readOnlyReason,
    offline,
    selectedCell,
    openDrawerKey,
    openContainerIds,
    sceneReady,
    setSceneReady,
    posterKey,
    visiblePoster,
    focusItem,
    toggleContainer,
    selectCell,
    openItem,
    feedback,
    dismissFeedback,
  } = state;
  return (
    <>
      <div className="cabinet-canvas">
        <CabinetScene
          cabinet={cabinet}
          cells={cells}
          items={cabinetItems}
          containers={containers}
          mood={mood}
          doorsOpen={doorsOpen}
          selectedCellKey={selectedCell}
          focusItemId={focusItem?.id ?? null}
          openDrawerKey={openDrawerKey}
          openContainerIds={openContainerIds}
          still={still}
          onSelectCell={selectCell}
          onSelectItem={openItem}
          onToggleContainer={toggleContainer}
          onFirstFrame={() => setSceneReady(true)}
          posterKey={posterKey}
        />
        {!sceneReady && !still && visiblePoster && (
          <img className={styles.poster} src={visiblePoster} alt="" aria-hidden />
        )}
        {!sceneReady && !still && !visiblePoster && (
          <div className={styles.loading} aria-live="polite">
            <span className={styles.loadingIso}>
              <IsoCabinet
                variant={variantForCabinet(cabinet.name, cabinet.template)}
                tint={room?.tint ?? "#C9805C"}
              />
            </span>
            <span className={styles.loadingText}>正在准备 3D 场景…</span>
          </div>
        )}
      </div>

      {(offline || !canWrite || feedback) && (
        <div className="cabinet-banners">
          {offline && (
            <div className={`state-banner ${styles.banner}`} data-testid="cabinet-offline-banner" role="status">
              <span className="state-banner__title">离线 · 只读</span>
              <span className="state-banner__caption">已显示上次加载的柜体场景，联网后才能修改</span>
            </div>
          )}
          {!canWrite && !offline && (
            <div className={`state-banner ${styles.banner}`} data-testid="cabinet-permission-notice" role="status">
              <Icon name="lock" size={13} strokeWidth={2} />
              <span className="state-banner__title">只读</span>
              <span className="state-banner__caption">{readOnlyReason}</span>
            </div>
          )}
          {feedback && (
            <div
              className={`inline-feedback inline-feedback--${feedback.tone} ${styles.feedback}`}
              data-testid="cabinet-feedback"
              data-tone={feedback.tone}
              role="status"
            >
              <span>{feedback.text}</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={dismissFeedback}
                ariaLabel="关闭提示"
              >
                知道了
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
