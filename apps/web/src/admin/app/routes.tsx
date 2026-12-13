/**
 * 管理台路由元素装配。
 *
 * 约束：路由表来自 `route-model.ts`（唯一来源）；视图全部静态导入，与客户端页面一起
 * 在入口构建中打包，进入任意管理台视图不产生新的 JS/CSS 请求。每个视图默认导出
 * 无 props 组件，自行读取 URL 状态。
 *
 * 边界：本模块只负责管理台内部路由，不负责 `/admin` 路径判定与权限守卫（在 `AppRoutes`）。
 */
import { Navigate, Route, Routes } from "react-router-dom";

import { AdminConsole } from "./AdminConsole";
import AuditView from "../views/ops/AuditView";
import BorrowsView from "../views/borrows/BorrowsView";
import CabinetsView from "../views/cabinets/CabinetsView";
import CatalogView from "../views/catalog/CatalogView";
import ContainersView from "../views/containers/ContainersView";
import ExchangeView from "../views/exchange/ExchangeView";
import ItemsView from "../views/items/ItemsView";
import JobsView from "../views/ops/JobsView";
import LowStockView from "../views/items/LowStockView";
import MembersView from "../views/members/MembersView";
import ModelsView from "../views/models/ModelsView";
import OpsCenterView from "../views/ops/OpsCenterView";
import OverviewView from "../views/overview/OverviewView";
import SettingsView from "../views/settings/SettingsView";
import StorageView from "../views/ops/StorageView";
import TaxonomyView from "../views/taxonomy/TaxonomyView";

/** 管理台路由表：挂在同一 SPA 的 `/admin` 路径下（设备壳之外，独立入口路由）。 */
export function AdminRoutes() {
  return (
    <Routes>
      <Route path="/admin" element={<AdminConsole />}>
        <Route index element={<OverviewView />} />
        <Route path="items" element={<ItemsView />} />
        <Route path="low-stock" element={<LowStockView />} />
        <Route path="cabinets" element={<CabinetsView />} />
        <Route path="containers" element={<ContainersView />} />
        <Route path="taxonomy" element={<TaxonomyView />} />
        <Route path="borrows" element={<BorrowsView />} />
        <Route path="catalog" element={<CatalogView />} />
        <Route path="models" element={<ModelsView />} />
        {/* 旧入口重定向：发行链已拆入导入导出（系统集）与运维中心（运行时状态）。 */}
        <Route path="library" element={<Navigate to="/admin/exchange?tab=system" replace />} />
        <Route path="exchange" element={<ExchangeView />} />
        <Route path="members" element={<MembersView />} />
        <Route path="ops/center" element={<OpsCenterView />} />
        <Route path="ops/jobs" element={<JobsView />} />
        <Route path="ops/audit" element={<AuditView />} />
        <Route path="ops/storage" element={<StorageView />} />
        <Route path="settings" element={<SettingsView />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}
