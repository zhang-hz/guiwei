/**
 * 找物聚焦：从查询参数定位物品时的浮层提示。
 *
 * 自 `screens/CabinetScreen.tsx` 拆分的页面子组件；状态与回调由页面以 `CabinetScreenState` 注入，
 * 组件只负责渲染与转发事件，不持有柜体业务规则。
 *
 * 视觉：找物聚焦条与底部 HUD 在 `components/surfaces/cabinet/CabinetScreen.module.css`。
 */
import { Icon } from "../../../lib/icons";
import styles from "../../../components/surfaces/cabinet/CabinetScreen.module.css";
import type { CabinetScreenState } from "../useCabinetScreenState";

export function FocusOverlay({ state }: { state: CabinetScreenState }) {
  const {
    navigate,
    doorsOpen,
    setDoorsOpen,
    cells,
    counts,
    inboxCount,
    isEmptyCabinet,
    canWrite,
    offline,
    readOnlyReason,
    openDrawerKey,
    setOpenDrawerKey,
    focusItem,
    focusPathText,
    focusHudVisible,
    pickedCell,
    addItemPath,
    setQuickContainerOpen,
  } = state;
  return (
    <>
      {focusItem && focusHudVisible && (
        <div className={`${styles.foundHud} glass`} data-testid="cabinet-found-hud">
          <span className={styles.foundIcon}>
            <Icon name="pin" size={17} strokeWidth={2} />
          </span>
          <span className={styles.foundBody}>
            <span className={styles.foundLabel}>找到啦</span>
            <span className={styles.foundName}>{focusItem.name}</span>
            <span className={styles.foundLoc} data-testid="cabinet-found-location">
              {focusPathText || pickedCell?.label || ""}
            </span>
          </span>
          <button
            className={styles.foundGo}
            data-testid="cabinet-found-open-item"
            onClick={() => navigate(`/items/${focusItem.id}`)}
          >
            查看
            <Icon name="chevronRight" size={13} strokeWidth={2.2} />
          </button>
        </div>
      )}

      <div className="cabinet-hud">
        <div className="cabinet-hud__quick">
          <button
            type="button"
            className={`${styles.quickCreate} glass glass--thin`}
            data-testid="cabinet-quick-create-container"
            aria-label={
              canWrite
                ? "添加收纳盒"
                : `添加收纳盒（${offline ? "离线时只能查看" : readOnlyReason ?? "只读成员不能创建"}）`
            }
            title={canWrite ? "给这个柜子添加收纳盒" : (readOnlyReason ?? undefined)}
            onClick={() => setQuickContainerOpen(true)}
          >
            <Icon name="box" size={15} strokeWidth={1.9} />
            <span>添加收纳盒</span>
            <Icon name="plus" size={12} strokeWidth={2.4} />
          </button>
        </div>
        <div className={`${styles.hudGlass} glass`}>
          <div className={styles.hudMeta}>
            <span className={styles.hudCount}>{counts.items}</span>
            <span className={styles.hudLabel}>
              {isEmptyCabinet ? (
                <span data-testid="cabinet-empty-state">空柜子 · 点 + 放入第一件物品</span>
              ) : (
                `件物品 · ${cells.length} 个格位`
              )}
            </span>
            <button
              type="button"
              className={`${styles.hudLabel} ${styles.inboxEntry}`}
              data-testid="cabinet-inbox-entry"
              data-count={inboxCount}
              disabled={inboxCount === 0}
              onClick={() => {
                if (inboxCount === 0) return;
                navigate("/inbox");
              }}
            >
              待归位 {inboxCount} 件
            </button>
          </div>
          <div className={styles.hudActions}>
            <button
              className={`hud-action ${styles.hudAction}`}
              aria-pressed={doorsOpen}
              data-testid="cabinet-hud-doors"
              onClick={() => setDoorsOpen(!doorsOpen)}
            >
              <Icon name="door" size={19} strokeWidth={1.9} />
              <span>{doorsOpen ? "关门" : "开门"}</span>
            </button>
            <button
              className={`hud-action ${styles.hudAction}`}
              aria-pressed={Boolean(openDrawerKey)}
              data-testid="cabinet-hud-drawer"
              onClick={() =>
                setOpenDrawerKey((key) =>
                  key ? null : cells.find((cell) => cell.kind === "drawer")?.key ?? null,
                )
              }
            >
              <Icon name="drawer" size={19} strokeWidth={1.9} />
              <span>抽屉</span>
            </button>
            <button
              className={styles.hudAdd}
              data-testid="cabinet-hud-add"
              onClick={() => navigate(addItemPath)}
              disabled={!canWrite}
              aria-label="添加物品到柜子"
            >
              <Icon name="plus" size={21} strokeWidth={2.1} />
            </button>
          </div>
        </div>
        <div className={styles.hint}>
          拖动旋转 · 双指缩放 · 点击格位查看
        </div>
      </div>
    </>
  );
}
