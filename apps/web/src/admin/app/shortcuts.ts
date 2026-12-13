/**
 * 管理台快捷键表的唯一事实来源。
 *
 * 用途：快捷键帮助浮层与命令面板展示同一份按键语义；键位实现分发在
 * `use-admin-hotkeys.ts`，这里只描述“按键 → 语义”，避免帮助文案与实现各写一份。
 *
 * 约束：G 序列的视图清单从 `route-model.ts` 派生，新增视图不需要改本文件。
 */
import type { DesktopShortcutGroup } from "../../components/desktop/ShortcutHelp";
import { ADMIN_VIEWS } from "./route-model";

/** 帮助浮层分组（全局 / 视图导航 / 列表选择 / 快捷操作）。 */
export const ADMIN_SHORTCUT_GROUPS: readonly DesktopShortcutGroup[] = [
  {
    title: "全局",
    entries: [
      { keys: ["⌘", "K"], label: "打开命令面板（Windows：Ctrl+K）" },
      { keys: ["?"], label: "打开这张快捷键帮助" },
      { keys: ["/"], label: "聚焦当前视图搜索框" },
      {
        keys: ["Esc"],
        label: "逐层关闭：命令面板 → 帮助 → 对话框 → 多选 → 详情 → 行焦点",
      },
    ],
  },
  {
    title: "视图导航",
    entries: ADMIN_VIEWS.filter((view) => view.sequence !== "").map((view) => ({
      keys: ["G", view.sequence.toUpperCase()],
      label: view.label,
    })),
  },
  {
    title: "列表选择",
    entries: [
      { keys: ["J"], label: "下一行（高亮并滚动可见）" },
      { keys: ["K"], label: "上一行" },
      { keys: ["Space"], label: "勾选 / 取消勾选当前行" },
      { keys: ["Enter"], label: "打开当前行（Inspector / 详情）" },
      { keys: ["E"], label: "编辑当前选中资源（详情打开时）" },
      { keys: ["Shift", "点击"], label: "从锚点行范围选择" },
      { keys: ["⌘", "点击"], label: "追加 / 取消勾选（Windows：Ctrl+点击）" },
    ],
  },
  {
    title: "快捷操作",
    entries: [
      { keys: ["⌘", "E"], label: "导出当前筛选（Windows：Ctrl+E）" },
      { keys: ["右键"], label: "打开行菜单：编辑 / 3D / 移动 / 待归位 / 删除" },
      { keys: ["Shift", "F10"], label: "用键盘打开当前行菜单" },
    ],
  },
];
