/**
 * 管理台运维「存储」视图：媒体配额、文件与磁盘水位（只读）。
 *
 * URL 契约：视图本身不再有页签；`/admin/ops/storage` 直接渲染存储用量面板。
 * 数据来自 `features/admin/queries.useAdminStorageQuery`；备份/发布/证书/系统状态
 * 已迁移到独立「运维中心」视图（`/admin/ops/center`），本视图不重复展示。
 * 视图根锚点（`admin-view-storage` / `data-admin-view=storage`）保留给侧栏、面包屑与 E2E。
 */
import StorageUsagePanel from "./StorageUsagePanel";
import "../../styles/views/ops.css";

/** 存储视图。 */
export default function StorageView() {
  return (
    <div
      className="adm-view adm-ops"
      data-testid="admin-view-storage"
      data-admin-view="storage"
    >
      <StorageUsagePanel />
    </div>
  );
}
