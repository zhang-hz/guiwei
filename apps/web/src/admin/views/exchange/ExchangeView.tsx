/**
 * 管理台「导入导出」视图：Tabs（导出 / 导入 / 系统集），默认导出页签。
 *
 * URL 契约：`?tab=export|import|system`（刷新、分享、返回键可还原）。
 * 导出与导入分属两个独立能力：导出是异步任务（创建 → 轮询进度 → 短期下载），
 * 导入是同步 dry-run + 幂等应用；两者都在各自页签内说明能力边界，不伪造上传/端点。
 * 「系统集」是环境级范围：导出/导入当前系统集发行物并应用，复用页内 stepper 与危险确认。
 */
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

import { Segmented } from "../../../components/Overlays";
import ExchangeExportTab from "./ExportTab";
import ExchangeImportTab from "./ImportTab";
import SystemSetPanel from "./SystemSetPanel";
import { readExchangeTab, type ExchangeTab } from "./model";
import "../../styles/views/exchange.css";

/** 页签选项；顺序即页内主路径顺序（数据导出 → 数据导入 → 系统集）。 */
const EXCHANGE_TABS: readonly { value: ExchangeTab; label: string }[] = [
  { value: "export", label: "导出" },
  { value: "import", label: "导入" },
  { value: "system", label: "系统集" },
];

/** 导入导出视图。 */
export default function ExchangeView() {
  const [params, setParams] = useSearchParams();
  const tab = readExchangeTab(params);

  const switchTab = useCallback(
    (next: ExchangeTab) => {
      if (next === tab) return;
      const nextParams = new URLSearchParams(params);
      // 默认页签不写参数，保持 URL 干净；切页签用 push，返回键可回到上一个页签。
      if (next === "export") nextParams.delete("tab");
      else nextParams.set("tab", next);
      setParams(nextParams);
    },
    [params, setParams, tab],
  );

  return (
    <div className="adm-view adm-exchange" data-testid="admin-view-exchange" data-admin-view="exchange">
      <div className="adm-view-head">
        <div className="adm-view-head__copy">
          <h2 className="adm-view-head__title">数据导入与导出</h2>
          <p className="adm-view-head__caption">
            物品与家庭数据导出生成本地文件（异步任务，短期可下载）；导入先做本地预检与服务端预览，确认后再写入。
            系统集按整包发行物导出/导入，先预演再应用。
          </p>
        </div>
        <div className="adm-view-head__actions" data-testid="admin-exchange-tabs">
          <Segmented<ExchangeTab>
            options={[...EXCHANGE_TABS]}
            value={tab}
            onChange={switchTab}
          />
        </div>
      </div>

      <section className="adm-exchange__body" data-testid="admin-exchange" aria-label="导入导出">
        {tab === "import" ? (
          <ExchangeImportTab />
        ) : tab === "system" ? (
          <SystemSetPanel />
        ) : (
          <ExchangeExportTab />
        )}
      </section>
    </div>
  );
}
