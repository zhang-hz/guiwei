/**
 * 回收站页签。
 *
 * 职责：物品/柜子/收纳盒三 tab 的呈现与切换；数量来自各 tab 的服务端列表（未加载时省略）。
 * 约束：tab 状态由页面写入 URL，刷新/深链保持当前 tab；视觉与命中区由公共 Segmented 承担。
 */
import { Segmented } from "../../../components/Overlays";
import { TRASH_TABS, type TrashTab } from "../model";

export function TrashTabs({
  active,
  counts,
  onChange,
}: {
  active: TrashTab;
  /** 各 tab 的已加载数量；null 表示尚未加载。 */
  counts: Partial<Record<TrashTab, number | null>>;
  onChange: (tab: TrashTab) => void;
}) {
  return (
    <Segmented
      ariaLabel="回收站资源类型"
      value={active}
      onChange={onChange}
      testIdPrefix="trash-tab"
      options={TRASH_TABS.map((tab) => {
        const count = counts[tab.id];
        return {
          value: tab.id,
          label: typeof count === "number" ? `${tab.label} ${count}` : tab.label,
        };
      })}
    />
  );
}
