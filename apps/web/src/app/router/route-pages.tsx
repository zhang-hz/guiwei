/**
 * 设备壳页面的静态元素表。
 *
 * 职责：在入口模块静态导入全部页面组件，并映射为路由元素。所有页面（含 3D、物品详情、
 * 扫码、模型生成、安装引导）都进入首屏构建，路由切换只做 React 渲染，不再请求代码。
 *
 * 边界：
 * - 不装配 `<Route>`、不套错误边界/角色守卫/转场层（这些在 `routes.tsx`）；
 * - 不包含管理台：`admin` 是壳外工作区，由 `AppRoutes` 单独渲染；
 * - 不在这里做数据预取或副作用；页面挂载后自行读取所需数据。
 *
 * 依赖方向：`screens/*` → 本模块 → `routes.tsx`；禁止页面反过来依赖路由装配。
 *
 * 关键不变量：元素表的键必须覆盖 `EAGER_PAGE_ROUTE_IDS`（`Record` 类型强制），
 * 且每个值都是静态导入的组件元素，不得使用 React 懒加载或运行时动态导入。
 */
import type { ReactNode } from "react";

import { AccountScreen } from "../../screens/Account";
import { AddItemScreen } from "../../screens/AddItem";
import { CabinetScreen } from "../../screens/CabinetScreen";
import { FamilyScreen } from "../../screens/Family";
import { FamilySettingsScreen } from "../../screens/FamilySettings";
import { FindScreen } from "../../screens/Find";
import { HomeScreen } from "../../screens/Home";
import { ImportScreen } from "../../screens/ImportScreen";
import { InboxScreen } from "../../screens/Inbox";
import { InstallScreen } from "../../screens/Install";
import { ItemDetailScreen } from "../../screens/ItemDetail";
import { ItemsScreen } from "../../screens/Items";
import { JoinScreen } from "../../screens/Join";
import { ModelsScreen } from "../../screens/ModelsScreen";
import { NewCabinetScreen } from "../../screens/NewCabinet";
import { NotificationsScreen } from "../../screens/Notifications";
import { OnboardingScreen } from "../../screens/Onboarding";
import { PairScreen } from "../../screens/Pair";
import { RoomsScreen } from "../../screens/Rooms";
import { ScanScreen } from "../../screens/Scan";
import { ScanCodeScreen } from "../../screens/ScanCode";
import { ScanDeepLinkScreen } from "../../screens/ScanDeepLink";
import { LabelsScreen } from "../../screens/Labels";
import { LabelEditorScreen } from "../../screens/LabelEditor";
import { LabelBatchScreen } from "../../screens/LabelBatch";
import { SpacesScreen } from "../../screens/Spaces";
import { TrashScreen } from "../../screens/Trash";
import type { EagerPageRouteId } from "./route-page-ids";

/** 设备壳内全部页面的静态元素表；键覆盖由 `EagerPageRouteId` 在编译期校验。 */
export const PAGE_ELEMENTS: Readonly<Record<EagerPageRouteId, ReactNode>> = {
  onboarding: <OnboardingScreen />,
  pair: <PairScreen />,
  join: <JoinScreen />,
  home: <HomeScreen />,
  spaces: <SpacesScreen />,
  rooms: <RoomsScreen />,
  find: <FindScreen />,
  family: <FamilyScreen />,
  "family-settings": <FamilySettingsScreen />,
  account: <AccountScreen />,
  cabinet: <CabinetScreen />,
  items: <ItemsScreen />,
  item: <ItemDetailScreen />,
  add: <AddItemScreen />,
  scan: <ScanScreen />,
  "scan-code": <ScanCodeScreen />,
  "scan-deeplink": <ScanDeepLinkScreen />,
  labels: <LabelsScreen />,
  "label-editor": <LabelEditorScreen />,
  "label-batch": <LabelBatchScreen />,
  import: <ImportScreen />,
  models: <ModelsScreen />,
  "new-cabinet": <NewCabinetScreen />,
  install: <InstallScreen />,
  inbox: <InboxScreen />,
  trash: <TrashScreen />,
  notifications: <NotificationsScreen />,
};
