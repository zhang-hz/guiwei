/**
 * 柜体 3D 页面 `/cabinets/:cabinetId`：页面壳、七态与子组件编排。
 *
 * 数据与派生在 `useCabinetScreenState`；格位/收纳盒等 Sheet 在 `features/cabinet/components`，
 * 页面只负责状态面板、3D 舞台与浮层装配。
 *
 * 布局：整个页面是 immersive 脚手架变体，但顶部导航行由共享 `ScreenScaffold`（NavBar）
 * 提供——标题居中、返回与右侧动作槽与其余推入页同一套几何，页面不自绘 topbar。
 * 导航行之下只有一个不滚动的内容区；3D 舞台的可用区高度由「内容区 − 实测底部 HUD」决定，
 * 实测值写入页面根的 `--cabinet-stage-bottom`，供画布让位（相机按画布尺寸取景）。
 *
 * 视觉：由 `components/surfaces/cabinet/CabinetScreen.module.css` 与
 * `CabinetSheets.module.css` 承担；本文件与 `styles/cabinet.css` 只保留页面布局。
 */
import { useLayoutEffect, useRef } from "react";

import { PageState } from "../app/states/PageState";
import { ScreenScaffold } from "../components/layout/ScreenScaffold";
import { NavCircle } from "../components/NavBar";
import { usePlatformBack } from "../platform/usePlatformNavigate";
import { useCabinetScreenState } from "../features/cabinet/useCabinetScreenState";
import { SceneStage } from "../features/cabinet/components/SceneStage";
import { FocusOverlay } from "../features/cabinet/components/FocusOverlay";
import { CellDetailSheet } from "../features/cabinet/components/CellDetailSheet";
import { ContainerDetailSheet } from "../features/cabinet/components/ContainerDetailSheet";
import { ContainerLayoutSheet } from "../features/cabinet/components/ContainerLayoutSheet";
import { ItemGroupSheet } from "../features/cabinet/components/ItemGroupSheet";
import { CabinetActionsSheet } from "../features/cabinet/components/CabinetActionsSheet";
import { NewContainerSheet } from "../features/cabinet/components/NewContainerSheet";
import { CreateContainerSheet } from "../features/cabinet/components/CreateContainerSheet";
import { ContainerMoveSheet } from "../features/cabinet/components/ContainerMoveSheet";
import styles from "../components/surfaces/cabinet/CabinetScreen.module.css";

/** 舞台与 HUD 之间的呼吸（cm/px 同值，布局层单位）。 */
const STAGE_HUD_GAP = 12;

export function CabinetScreen() {
  const screen = useCabinetScreenState();
  const goBack = usePlatformBack("/spaces");
  const state = screen.state;
  const sceneRootRef = useRef<HTMLDivElement | null>(null);
  /** ready 态才渲染底部 HUD；用它触发量测（state 从空到有值时也要重新量）。 */
  const hasScene = state !== null;

  /*
   * 3D 可用区 = 导航行之下、底部 HUD 之上。HUD 高度由内容决定（快捷新建/计数/操作行），
   * 因此不写死取景留白，而是量测后写入 `--cabinet-stage-bottom`：画布让位、相机按画布
   * 尺寸居中取景，模型中心与可用区中心一致。管理台复用 `CabinetScene` 时没有该 HUD，
   * 变量为 0px，画布保持全舞台。
   */
  useLayoutEffect(() => {
    if (!hasScene) return;
    const root = sceneRootRef.current;
    const hud = root?.querySelector<HTMLElement>(".cabinet-hud");
    if (!root || !hud || typeof ResizeObserver === "undefined") return;
    const apply = () => {
      // 画布下沿 = HUD 顶边 − 呼吸；HUD 本身还有底部偏移（bottom: --sp-4），
      // 因此用「舞台底边到 HUD 顶边」的距离而不是 HUD 自身高度。
      const stageBottomToHudTop = root.getBoundingClientRect().bottom - hud.getBoundingClientRect().top;
      root.style.setProperty(
        "--cabinet-stage-bottom",
        `${Math.round(stageBottomToHudTop) + STAGE_HUD_GAP}px`,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(hud);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--cabinet-stage-bottom");
    };
  }, [hasScene]);

  if (!state) {
    // 无缓存场景的离线态不渲染 3D 舞台：用「空/离线」面板给出原因与重试，而不是假装加载中。
    const offlineWithoutCache = screen.status === "offline-readonly";
    const pageState = offlineWithoutCache
      ? "empty"
      : screen.status === "empty"
        ? "empty"
        : screen.status === "permission-denied"
          ? "permission-denied"
          : screen.status === "conflict"
            ? "conflict"
            : screen.status === "error"
              ? "error"
              : "loading";
    return (
      <ScreenScaffold
        kind="immersive"
        measure="none"
        className="cabinet-page"
        testId="cabinet-scaffold"
        title="柜子"
        onBack={() => screen.goBack()}
      >
        <div
          ref={sceneRootRef}
          className={`cabinet-screen cabinet-screen--state ${styles.screen}`}
          data-testid="cabinet-scene"
          data-state={screen.status}
        >
          <div className="cabinet-state">
            <div className="cabinet-state__body">
              <PageState
                state={pageState}
                title={screen.title}
                description={screen.description}
                error={pageState === "error" ? screen.error : undefined}
                actionLabel={
                  offlineWithoutCache
                    ? "重试"
                    : pageState === "error"
                      ? "重试"
                      : pageState === "empty"
                        ? "回空间页"
                        : undefined
                }
                onAction={
                  offlineWithoutCache
                    ? screen.retry
                    : pageState === "error"
                      ? screen.retry
                      : pageState === "empty" || pageState === "permission-denied"
                        ? () => goBack()
                        : pageState === "conflict"
                          ? screen.retry
                          : undefined
                }
                secondaryActionLabel={
                  offlineWithoutCache || pageState === "conflict" ? "回空间页" : undefined
                }
                onSecondaryAction={
                  offlineWithoutCache || pageState === "conflict" ? () => goBack() : undefined
                }
              />
              {offlineWithoutCache && (
                <p className="permission-notice" data-testid="cabinet-offline-cache-missing">
                  离线时只能查看之前加载过的柜体；联网后打开这个柜子，下次即可离线浏览。
                </p>
              )}
            </div>
          </div>
        </div>
      </ScreenScaffold>
    );
  }

  return (
    <ScreenScaffold
      kind="immersive"
      measure="none"
      className="cabinet-page"
      testId="cabinet-scaffold"
      title={state.cabinet.name}
      subtitle={`${state.room?.name ?? ""} · ${state.counts.items} 件`}
      onBack={() => screen.goBack()}
      navRight={
        <>
          <span data-testid="cabinet-list-open">
            <NavCircle icon="list" label="列表视图" onClick={() => state.setListOpen(true)} />
          </span>
          <NavCircle
            icon="more"
            label="更多"
            onClick={() => {
              state.setMenuConfirmDelete(false);
              state.setMenuOpen(true);
            }}
          />
        </>
      }
    >
      <div
        ref={sceneRootRef}
        className={`cabinet-screen ${styles.screen}`}
        data-testid="cabinet-scene"
        data-state={screen.status}
      >
        <SceneStage state={state} />
        <FocusOverlay state={state} />
        <CellDetailSheet state={state} />
        <ContainerDetailSheet state={state} />
        <ContainerLayoutSheet state={state} />
        <ItemGroupSheet state={state} />
        <CabinetActionsSheet state={state} />
        <NewContainerSheet state={state} />
        <CreateContainerSheet
          open={state.quickContainerOpen}
          cabinetId={state.cabinet.id}
          cabinetName={state.cabinet.name}
          cells={state.cells.map((cell) => ({
            key: cell.key,
            label: cell.label,
            itemCount: cell.itemCount,
            containerCount: cell.containerCount,
          }))}
          initialCellKey={state.selectedCell}
          canWrite={state.canWrite}
          online={!state.offline}
          onClose={() => state.setQuickContainerOpen(false)}
        />
        <ContainerMoveSheet state={state} />
      </div>
    </ScreenScaffold>
  );
}
