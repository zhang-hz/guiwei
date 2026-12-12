/**
 * 低库存视图：复用物品视图实现，固定 `filter=low`。
 *
 * 设计契约（06 §2.1）：低库存与首页提醒、提醒中心同口径，列表与批量能力与物品视图一致；
 * 差异只在筛选被固定、Inspector 默认用于补货/盘点，因此不复制一份表格与批量逻辑。
 */
import { ItemsWorkspace } from "./ItemsView";

export function LowStockView() {
  return <ItemsWorkspace scope="low-stock" />;
}

export default LowStockView;
