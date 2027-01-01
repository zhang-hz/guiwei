#!/usr/bin/env node
/**
 * 共享 UI 组件注册表（唯一权威清单）。
 *
 * 职责：声明《UI 框架》允许存在的共享组件文件、导出名、所属能力族（按钮/卡片/行/切换器/
 * 状态/页头/底部等）、准入状态与唯一职责；校验共享目录中不出现未登记组件，并生成人读的
 * `docs/design/component-registry.md`。
 *
 * 边界：不判断组件视觉实现、不替代设计评审、不生成组件代码；不登记页面/功能层组件
 * （`screens/`、`features/`），页面层出现“第二套共享组件”由 `tsx-gate.mjs` 拦截。
 * 不登记管理台专用组件（`components/desktop/**` 等）与页面级 surfaces/screens 私有实现。
 * 审批链、评审文档机器校验、领域组合边界与冻结消费由 `component-admission.mjs`（REG-06…13）
 * 负责；本模块只承载数据与结构规则 REG-01…05。
 *
 * 依赖方向：只依赖 Node 内置模块与 `component-admission-data.mjs`（准入元数据/领域组合/
 * 待合并清单/快照路径）；被 `tsx-gate.mjs`、`component-admission.mjs`、`ui-framework-check.mjs`
 * 与注册表文档生成入口消费；禁止依赖 React、业务源码或 CI 入口。
 *
 * 关键不变量：
 * - 每个共享组件文件必须在此登记且只属于一个能力族；能力族内职责互斥；
 * - 非存量组件必须带 canonical/deprecated 状态、Lead 批准与 reviewRef；单消费视觉组件
 *   与同角色组件由 REG-09/REG-10 拒绝（见 component-admission.mjs）；
 * - 注册表指纹包含准入元数据与存量快照摘要；文档缺登记名或指纹不符时门禁失败；
 * - 页面层禁止复刻的命名后缀由本表的 PAGE_DUPLICATE_COMPONENT_PATTERN 统一提供。
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ADMISSION_APPROVER,
  ADMISSION_DOC_PATH,
  ADMISSION_SNAPSHOT_PATH,
  DOMAIN_COMPOSITIONS,
  GRANDFATHER_REVIEW_REF,
  LEGACY_SHARED_OVERRIDES,
  PENDING_MERGES,
  SHARED_ADMISSION,
} from "./component-admission-data.mjs";

/** 允许存在共享组件的四个目录（相对 `apps/web/src`）。 */
export const SHARED_COMPONENT_DIRS = Object.freeze([
  "components/ui",
  "components/layout",
  "components/fields",
  "components/patterns",
]);

/** 页面/功能层禁止复刻的共享组件命名后缀（“第二套按钮/卡片/行/切换器/状态/页头/底部”）。 */
export const PAGE_DUPLICATE_COMPONENT_PATTERN =
  /(?:Button|Btn|Card|Row|Switch|Toggle|Segmented|Badge|Status|Header|BottomBar|TabBar|NavBar|Nav|Dock)$/u;

/**
 * 能力族：唯一权威组件 + 职责分工 + 禁止重复规则。
 *
 * `members` 中每一项的 `file` 是相对 `apps/web/src` 的 POSIX 路径；`exports` 是该文件
 * 对外暴露的组件名（含同一职责下的伴随结构，如 `FieldGroup` + `FormGrid`）。
 */
export const SHARED_COMPONENT_FAMILIES = Object.freeze([
  Object.freeze({
    id: "button",
    title: "按钮与点击触发",
    authority: "components/ui",
    forbidden: "不得在页面/功能层新建任何按钮组件、按钮样式或原生 <button>；差异只能来自 Button 的 variant/size/block。",
    members: Object.freeze([
      Object.freeze({
        file: "components/ui/Button.tsx",
        exports: Object.freeze(["Button"]),
        role: "填充/描边/幽灵/危险/文字链按钮的唯一公共入口；三档尺寸与 loading/disabled 契约。",
      }),
      Object.freeze({
        file: "components/ui/IconButton.tsx",
        exports: Object.freeze(["IconButton"]),
        role: "纯图标按钮的唯一入口；视觉尺寸 28/34/40，命中区由 L1 扩到 44。",
      }),
      Object.freeze({
        file: "components/ui/LinkButton.tsx",
        exports: Object.freeze(["LinkButton"]),
        role: "行内文字链式动作的唯一入口（行尾“查看/管理”等次级动作）。",
      }),
      Object.freeze({
        file: "components/ui/TableRowAction.tsx",
        exports: Object.freeze(["TableRowAction"]),
        role: "表格/列表行内 28px 动作的唯一形态；命中区由 L1 扩到 44。",
      }),
      Object.freeze({
        file: "components/ui/RowButton.tsx",
        exports: Object.freeze(["RowButton"]),
        role: "整行/整卡可点按钮的唯一入口；四种固定布局，替代页面自拼原生按钮行（`className=row`）。",
      }),
      Object.freeze({
        file: "components/ui/ChipButton.tsx",
        exports: Object.freeze(["ChipButton"]),
        role: "胶囊切换按钮的唯一入口（筛选项/视图选择/预检项）；aria-pressed 状态由组件维护。",
      }),
    ]),
  }),
  Object.freeze({
    id: "content-block",
    title: "卡片与内容块",
    authority: "components/layout + styles/content-blocks.css",
    forbidden: "不得在页面/功能层新建“页面专属卡片/统计块/媒体卡”；卡片视觉只在 content-blocks.css 一份。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/CardSection.tsx",
        exports: Object.freeze(["CardSection"]),
        role: "标题 + 卡片区块的唯一结构；替代 section-header + settings-card 手工拼装。",
      }),
      Object.freeze({
        file: "components/layout/MediaCard.tsx",
        exports: Object.freeze(["MediaCard"]),
        role: "服务端缩略图 + 名称 + 位置的可点媒体卡唯一实现。",
      }),
      Object.freeze({
        file: "components/layout/RoomCard.tsx",
        exports: Object.freeze(["RoomCard"]),
        role: "房间插画 + 名称 + 柜子数的可点卡片唯一实现。",
      }),
      Object.freeze({
        file: "components/layout/ActionTile.tsx",
        exports: Object.freeze(["ActionTile"]),
        role: "图标 + 标签的行动瓦片唯一实现（拍照/扫码/新建等入口）。",
      }),
      Object.freeze({
        file: "components/layout/StatBlock.tsx",
        exports: Object.freeze(["StatBlock"]),
        role: "数值 + 标签的统计块唯一实现（家庭/空间概览）。",
      }),
    ]),
  }),
  Object.freeze({
    id: "media",
    title: "媒体展示槽",
    authority: "components/layout",
    forbidden: "不得在页面/功能层新建第二套固定比例媒体容器；照片/3D/视频共享同一几何槽，比例档位只来自 MediaStage。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/MediaStage.tsx",
        exports: Object.freeze(["MediaStage"]),
        role: "展示区主媒体的固定比例槽唯一实现；只提供比例 + 填充几何，不渲染状态/设置动作。",
      }),
    ]),
  }),
  Object.freeze({
    id: "row",
    title: "行与设置项",
    authority: "components/layout + styles/primitives.css",
    forbidden: "不得在页面/功能层新建列表行/设置行/提醒行组件；行视觉、命中区、分隔线只在 L1。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/ListRow.tsx",
        exports: Object.freeze(["ListRow"]),
        role: "列表行原语（行首视觉 + 主体 + 尾部动作）的唯一实现。",
      }),
      Object.freeze({
        file: "components/layout/SettingsRow.tsx",
        exports: Object.freeze(["SettingsRow"]),
        role: "标签 + 值/控件的设置行唯一实现（含父开关下 dependent 子参数行与两列布局）；标签不换行、控件右侧可收缩，不提供行尾单位列，单位由控件自身承载。",
      }),
      Object.freeze({
        file: "components/layout/ReminderRow.tsx",
        exports: Object.freeze(["ReminderRow"]),
        role: "色点 + 标题/说明的提醒行唯一实现，可选尾部控件。",
      }),
    ]),
  }),
  Object.freeze({
    id: "switcher",
    title: "切换器与选项",
    authority: "components/layout + styles/controls.css",
    forbidden: "不得在页面/功能层新建切换器/分段/标签页组件；三层页签与筛选只能消费本族。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/Segmented.tsx",
        exports: Object.freeze(["Segmented"]),
        role: "视图内切换的唯一公共入口（三层页签中的 Segmented 层）。",
      }),
      Object.freeze({
        file: "components/layout/Chip.tsx",
        exports: Object.freeze(["Chip"]),
        role: "筛选/分类标签的唯一公共入口（三层页签中的 Chips 层）。",
      }),
      Object.freeze({
        file: "components/layout/ChipsScroller.tsx",
        exports: Object.freeze(["ChipsScroller"]),
        role: "横向选项（≥5 或宽度不定）的唯一样式与滚动入口。",
      }),
      Object.freeze({
        file: "components/fields/Switch.tsx",
        exports: Object.freeze(["Switch"]),
        role: "开关状态的唯一公共入口（iOS 风格拨动开关）。",
      }),
      Object.freeze({
        file: "components/fields/Checkbox.tsx",
        exports: Object.freeze(["Checkbox"]),
        role: "受控勾选的唯一公共入口。",
      }),
      Object.freeze({
        file: "components/fields/Radio.tsx",
        exports: Object.freeze(["Radio"]),
        role: "受控单选的唯一公共入口。",
      }),
    ]),
  }),
  Object.freeze({
    id: "status",
    title: "状态与反馈",
    authority: "components/layout + styles/feedback.css",
    forbidden: "不得在页面/功能层新建状态徽标/提示条/空态/错误态组件；七态只能由 StatePanel 与既有反馈块承担。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/StatePanel.tsx",
        exports: Object.freeze(["StatePanel"]),
        role: "七态（loading/empty/error/offline-readonly/permission-denied/conflict 等）的唯一呈现入口。",
      }),
      Object.freeze({
        file: "components/layout/Badge.tsx",
        exports: Object.freeze(["Badge"]),
        role: "短状态标签的唯一公共入口；tone 只取语义色。",
      }),
      Object.freeze({
        file: "components/layout/Banner.tsx",
        exports: Object.freeze(["Banner"]),
        role: "页面顶部细条提示（离线只读/能力边界/反馈结果）的唯一实现。",
      }),
    ]),
  }),
  Object.freeze({
    id: "header",
    title: "页头与区块标题",
    authority: "components/layout + styles/page-head.css",
    forbidden: "不得在页面/功能层自绘页头或手写 <h1>–<h6>；标题层级只来自本族。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/PageHeader.tsx",
        exports: Object.freeze(["PageHeader"]),
        role: "tab 页固定页头的唯一结构（display 标题 + caption + 工具槽）。",
      }),
      Object.freeze({
        file: "components/layout/SectionHeader.tsx",
        exports: Object.freeze(["SectionHeader"]),
        role: "区块标题 + 可选单个文字动作的唯一结构。",
      }),
    ]),
  }),
  Object.freeze({
    id: "action-area",
    title: "底部与操作区",
    authority: "components/layout + styles/shell.css",
    forbidden: "不得在页面/功能层自绘底部操作条/悬浮坞；安全区与命中区只由壳层承担。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/ActionBar.tsx",
        exports: Object.freeze(["ActionBar"]),
        role: "整行底部操作区的唯一实现（跨页主/次操作）。",
      }),
      Object.freeze({
        file: "components/layout/ActionDock.tsx",
        exports: Object.freeze(["ActionDock"]),
        role: "悬浮胶囊操作入口的唯一样式与布局；form 变体承担表单页唯一主操作 + 文字次操作 + 原因 notice。",
      }),
    ]),
  }),
  Object.freeze({
    id: "overlay",
    title: "面板与确认层",
    authority: "components/layout + styles/overlays.css",
    forbidden: "不得在页面/功能层新建 Sheet/Dialog/菜单/确认层；确认流程只有 ConfirmFlow 一个模板。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/Sheet.tsx",
        exports: Object.freeze(["Sheet"]),
        role: "底部面板的唯一公共入口（detent/标题/动作槽）。",
      }),
      Object.freeze({
        file: "components/layout/SheetSection.tsx",
        exports: Object.freeze(["SheetSection"]),
        role: "Sheet 内区块标题 + 内容的唯一间距结构（field 档 gap）。",
      }),
      Object.freeze({
        file: "components/layout/ConfirmDialog.tsx",
        exports: Object.freeze(["ConfirmDialog"]),
        role: "确认表面原语；仅供 ConfirmFlow 内部组合，不从 layout/index 暴露给页面。",
      }),
      Object.freeze({
        file: "components/patterns/ConfirmFlow.tsx",
        exports: Object.freeze(["ConfirmFlow"]),
        role: "确认流程模板（触发 → 确认层 → pending → 失败内联 → 关闭）的唯一入口。",
      }),
      Object.freeze({
        file: "components/layout/AccountMenu.tsx",
        exports: Object.freeze(["AccountMenu"]),
        role: "账号菜单浮层的唯一实现。",
      }),
      Object.freeze({
        file: "components/layout/NotificationBell.tsx",
        exports: Object.freeze(["NotificationBell"]),
        role: "通知入口（铃铛 + 未读徽标）的唯一实现。",
      }),
    ]),
  }),
  Object.freeze({
    id: "field",
    title: "表单控件与字段",
    authority: "components/layout + components/fields + styles/fields.css",
    forbidden: "不得在页面/功能层手写 <input>/<select>/<textarea>/<label> 或新建字段组件；字段语义与错误槽位只在本族。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/FormField.tsx",
        exports: Object.freeze(["FormField"]),
        role: "标签 + 控件 + 提示/错误的唯一字段容器；错误不改变字段几何。",
      }),
      Object.freeze({
        file: "components/layout/FieldGroup.tsx",
        exports: Object.freeze(["FieldGroup", "FormGrid"]),
        role: "表单分组与双列网格的唯一结构（分组标题/说明/错误摘要槽）。",
      }),
      Object.freeze({
        file: "components/layout/FormOutline.tsx",
        exports: Object.freeze(["FormOutline"]),
        role: "表单吸顶分组大纲的唯一实现（44pt 吸顶高度与锚点对齐）。",
      }),
      Object.freeze({
        file: "components/layout/SelectField.tsx",
        exports: Object.freeze(["SelectField"]),
        role: "受控单选（可搜索 combobox 变体）的唯一入口。",
      }),
      Object.freeze({
        file: "components/layout/SliderField.tsx",
        exports: Object.freeze(["SliderField"]),
        role: "带数值读数的比例/区间滑杆唯一入口（可选快捷档位）。",
      }),
      Object.freeze({
        file: "components/layout/NumberStepper.tsx",
        exports: Object.freeze(["NumberStepper"]),
        role: "受控整数控件的唯一入口；支持 `appearance=\"stepper\"`（− / 数值 / +）与 `appearance=\"field\"`（直接输入），`unit` 在控件框内显示并用于 `aria-valuetext`。",
      }),
      Object.freeze({
        file: "components/fields/Input.tsx",
        exports: Object.freeze(["Input"]),
        role: "受控单行文本输入的唯一公共入口；可选 `unit` 在框内显示。",
      }),
      Object.freeze({
        file: "components/fields/Textarea.tsx",
        exports: Object.freeze(["Textarea"]),
        role: "受控多行文本输入的唯一公共入口。",
      }),
      Object.freeze({
        file: "components/fields/SearchField.tsx",
        exports: Object.freeze(["SearchField"]),
        role: "列表/目录页搜索框的唯一公共入口。",
      }),
      Object.freeze({
        file: "components/fields/DateField.tsx",
        exports: Object.freeze(["DateField"]),
        role: "日期字段的唯一入口；只接受 YYYY-MM-DD 字符串契约并保留原生日期选择器。",
      }),
      Object.freeze({
        file: "components/fields/ColorPicker.tsx",
        exports: Object.freeze(["ColorPicker"]),
        role: "颜色选择的唯一入口（常驻 8 色 + 更多颜色分组 + 无颜色；不提供任意取色）。",
      }),
      Object.freeze({
        file: "components/fields/TagEditor.tsx",
        exports: Object.freeze(["TagEditor"]),
        role: "标签编辑器的唯一入口（chips + 输入 + Enter/逗号添加，去重与上限由调用方传入）。",
      }),
      Object.freeze({
        file: "components/fields/StatusField.tsx",
        exports: Object.freeze(["StatusField"]),
        role: "可写状态下拉 / 只读状态展示的唯一入口；二次确认由调用方状态机决定。",
      }),
      Object.freeze({
        file: "components/fields/QuantityStepper.tsx",
        exports: Object.freeze(["QuantityStepper"]),
        role: "非库存型物品数量的唯一入口；数量控件单位在框内显示（经 `NumberStepper`），库存型数量只读并引导到库存卡。",
      }),
      Object.freeze({
        file: "components/fields/DimensionGroup.tsx",
        exports: Object.freeze(["DimensionGroup"]),
        role: "长/宽/高（cm）三边同填或同空的唯一尺寸组；三边单位各自在框内。",
      }),
      Object.freeze({
        file: "components/fields/PackagingEditor.tsx",
        exports: Object.freeze(["PackagingEditor"]),
        role: "包装计量链编辑器的唯一入口（外/内/基础单位与换算）。",
      }),
      Object.freeze({
        file: "components/fields/SpecRows.tsx",
        exports: Object.freeze(["SpecRows"]),
        role: "规格行编辑器的唯一入口（表头 + 可增删行，最多 20 行）。",
      }),
    ]),
  }),
  Object.freeze({
    id: "structure",
    title: "页面骨架与结构原语",
    authority: "components/layout + components/patterns",
    forbidden: "不得在页面/功能层新建页面骨架、页头容器、堆叠/工具栏原语；结构槽位只由本族提供。",
    members: Object.freeze([
      Object.freeze({
        file: "components/layout/ScreenScaffold.tsx",
        exports: Object.freeze(["ScreenScaffold"]),
        role: "页面唯一允许的根结构（安全区/导航/工具栏/唯一滚动视口/操作行）。",
      }),
      Object.freeze({
        file: "components/layout/Stack.tsx",
        exports: Object.freeze(["Stack"]),
        role: "语义间距堆叠的唯一结构（section/group/field/tight 四档 gap，禁止页面写像素 gap）。",
      }),
      Object.freeze({
        file: "components/layout/Toolbar.tsx",
        exports: Object.freeze(["Toolbar", "ToolbarRow"]),
        role: "导航之下、滚动区之上的固定工具行唯一结构（筛选/搜索/分段）。",
      }),
      Object.freeze({
        file: "components/layout/SetupGuide.tsx",
        exports: Object.freeze(["SetupGuide"]),
        role: "编号步骤引导块的唯一结构（开始使用/安装步骤）。",
      }),
      Object.freeze({
        file: "components/layout/shell-chrome.tsx",
        exports: Object.freeze(["ShellChromeProvider"]),
        role: "壳层 chrome 状态（表面/操作区/任务胶囊/滚动）唯一上下文；页面不得自持。",
      }),
    ]),
  }),
  Object.freeze({
    id: "template",
    title: "页面模板",
    authority: "components/patterns",
    forbidden: "不得在页面/功能层新建第二套页面模板；骨架 + 必备状态 + 动作位置只由模板提供。",
    members: Object.freeze([
      Object.freeze({
        file: "components/patterns/ListPage.tsx",
        exports: Object.freeze(["ListPage"]),
        role: "列表/网格页模板（标题 + 工具行 + 内容 + 七态槽位）。",
      }),
      Object.freeze({
        file: "components/patterns/DetailPage.tsx",
        exports: Object.freeze(["DetailPage"]),
        role: "详情页模板（页头 + 身份块 + 分区内容 + 可选操作区 + 七态槽位）。",
      }),
      Object.freeze({
        file: "components/patterns/FormPage.tsx",
        exports: Object.freeze(["FormPage"]),
        role: "表单/表单式流程页模板（脚手架 + 分组字段 + 底部操作区 + 七态槽位）。",
      }),
      Object.freeze({
        file: "components/patterns/SettingsPage.tsx",
        exports: Object.freeze(["SettingsPage"]),
        role: "设置页模板（页头 + 分区页签 + SettingsRow 分组 + 七态槽位）。",
      }),
      Object.freeze({
        file: "components/patterns/AdminView.tsx",
        exports: Object.freeze(["AdminView"]),
        role: "管理台视图薄模板（header + 筛选 + 表格/内容 + Inspector/Dialog + 批量条槽位）。",
      }),
    ]),
  }),
]);

/** 组件名 → 所属族，由族成员表导出，供其他规则查询。 */
export const SHARED_COMPONENT_NAMES = new Set(
  SHARED_COMPONENT_FAMILIES.flatMap((family) =>
    family.members.flatMap((member) => member.exports),
  ),
);

/** 组件文件 → 注册信息索引。 */
const COMPONENT_BY_FILE = new Map();
for (const family of SHARED_COMPONENT_FAMILIES) {
  for (const member of family.members) {
    COMPONENT_BY_FILE.set(member.file, { family: family.id, ...member });
  }
}

/** 仓库根绝对路径（用于读取存量快照摘要，不参与源码扫描）。 */
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url)).replace(/[\\/]$/u, "");

/** 存量豁免快照摘要（文件数 + 内容摘要）；缺失时摘要为空串。 */
function readSnapshotSummary() {
  try {
    const raw = JSON.parse(readFileSync(path.join(REPO_ROOT, ADMISSION_SNAPSHOT_PATH), "utf8"));
    if (raw?.version !== 1 || typeof raw.components !== "object" || raw.components === null) {
      return { digest: "", count: 0 };
    }
    const entries = Object.entries(raw.components).sort(([left], [right]) => left.localeCompare(right));
    const digest = createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 12);
    return { digest, count: entries.length };
  } catch {
    return { digest: "", count: 0 };
  }
}

/**
 * 解析单个共享组件的准入元数据：存量默认「grandfather 豁免」，本轮新增组件由
 * `component-admission-data.mjs` 的覆盖数据提供审批/评审/迁移/消费方信息。
 *
 * @param {string} file 相对 `apps/web/src` 的组件文件。
 * @returns {{status: string, visual: string, approvedBy: string, reviewRef: string,
 *   replaces: string[], consumers: string[], migration: string}} 准入元数据。
 */
function resolveAdmission(file) {
  const legacyOverride = LEGACY_SHARED_OVERRIDES[file] ?? {};
  const reviewed = SHARED_ADMISSION[file] ?? {};
  return {
    status: "canonical",
    visual: "owned",
    approvedBy: "legacy-grandfather",
    reviewRef: GRANDFATHER_REVIEW_REF,
    replaces: [],
    consumers: [],
    migration: "",
    ...legacyOverride,
    ...reviewed,
  };
}

/**
 * 共享组件准入记录（能力族 + 导出 + 准入元数据），供 `component-admission.mjs` 与
 * 文档生成消费。
 */
export const SHARED_COMPONENT_RECORDS = Object.freeze(
  SHARED_COMPONENT_FAMILIES.flatMap((family) =>
    family.members.map((member) =>
      Object.freeze({
        file: member.file,
        exports: member.exports,
        family: family.id,
        familyTitle: family.title,
        role: member.role,
        ...resolveAdmission(member.file),
      }),
    ),
  ),
);

/**
 * 读取共享目录中的组件导出名（与门禁同口径的正则提取）。
 *
 * @param {string} text 组件文件文本。
 * @returns {string[]} 组件导出名（按字母序）。
 */
export function extractComponentExports(text) {
  const names = new Set();
  for (const match of text.matchAll(
    /export\s+(?:default\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9_]*)/gu,
  )) {
    names.add(match[1]);
  }
  for (const match of text.matchAll(/export\s*\{([^}]*)\}/gu)) {
    for (const part of match[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/u).pop()?.trim() ?? "";
      if (/^[A-Z]/u.test(name) && !name.endsWith("Props")) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * 扫描共享组件目录，得到实际存在的组件文件与导出名。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{file: string, exports: string[]}>} 实际清单（按文件排序）。
 */
export function scanSharedComponents(webSrc) {
  const found = [];
  /** 递归收集 TSX（排除测试）。 */
  function walk(relativeDir) {
    const absoluteDir = path.join(webSrc, relativeDir);
    let entries;
    try {
      entries = readdirSync(absoluteDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(relative);
      } else if (entry.name.endsWith(".tsx") && !entry.name.endsWith(".test.tsx")) {
        const text = readFileSync(path.join(webSrc, relative), "utf8");
        const exports = extractComponentExports(text);
        if (exports.length > 0) found.push({ file: relative, exports });
      }
    }
  }
  for (const dir of SHARED_COMPONENT_DIRS) walk(dir);
  return found.sort((left, right) => left.file.localeCompare(right.file));
}

/**
 * 校验注册表与共享目录一致（未登记/漏登记/导出漂移）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Array<{rule: string, file: string, key: string, detail: string}>} 违规列表。
 */
export function validateSharedRegistry(webSrc) {
  const violations = [];
  const actual = scanSharedComponents(webSrc);
  const actualFiles = new Set(actual.map((entry) => entry.file));
  for (const entry of actual) {
    const registered = COMPONENT_BY_FILE.get(entry.file);
    if (!registered) {
      violations.push({
        rule: "REG-01",
        file: entry.file,
        key: "unregistered",
        detail: `共享组件文件未在 component-registry 登记：${entry.file}（${entry.exports.join(", ")}）；新增共享组件必须先证明无同类并登记唯一职责`,
      });
      continue;
    }
    const registeredExports = new Set(registered.exports);
    const extra = entry.exports.filter((name) => !registeredExports.has(name));
    if (extra.length > 0) {
      violations.push({
        rule: "REG-02",
        file: entry.file,
        key: `unregistered-exports:${extra.join(",")}`,
        detail: `共享组件新增导出未登记：${extra.join(", ")}；在注册表补唯一职责后再使用`,
      });
    }
  }
  for (const [file] of COMPONENT_BY_FILE) {
    if (!actualFiles.has(file)) {
      violations.push({
        rule: "REG-03",
        file,
        key: "stale-registration",
        detail: `注册表登记的文件已不存在或不再导出组件：${file}；删除登记或恢复组件`,
      });
    }
  }
  for (const dir of SHARED_COMPONENT_DIRS) {
    const cssModules = collectCssModules(webSrc, dir);
    for (const moduleFile of cssModules) {
      const moduleName = path.basename(moduleFile);
      const importers = actual.some((entry) => {
        const text = readFileSync(path.join(webSrc, entry.file), "utf8");
        return text.includes(moduleName);
      });
      if (!importers) {
        violations.push({
          rule: "REG-04",
          file: moduleFile,
          key: "orphan-module-css",
          detail: `共享组件样式 Module 没有被同目录组件导入：${moduleFile}；删除死样式或在组件内消费`,
        });
      }
    }
  }
  return violations;
}

/**
 * 收集某共享目录下的 CSS Module 文件。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @param {string} relativeDir 共享目录（相对路径）。
 * @returns {string[]} CSS Module 相对路径列表。
 */
function collectCssModules(webSrc, relativeDir) {
  const files = [];
  /** 递归收集。 */
  function walk(relative) {
    let entries;
    try {
      entries = readdirSync(path.join(webSrc, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith(".module.css")) files.push(child);
    }
  }
  walk(relativeDir);
  return files;
}

/**
 * 统计每个共享组件的消费点（`<Name` 标签出现过的源文件数，排除组件自身文件）。
 *
 * @param {string} webSrc `apps/web/src` 绝对路径。
 * @returns {Map<string, number>} 组件名 → 消费文件数。
 */
export function collectConsumers(webSrc) {
  const sourceFiles = [];
  /** 递归收集 TSX/TS（排除测试与构建目录）。 */
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === "dist") continue;
        walk(full);
      } else if (
        (entry.name.endsWith(".tsx") || entry.name.endsWith(".ts")) &&
        !entry.name.endsWith(".test.tsx") &&
        !entry.name.endsWith(".test.ts")
      ) {
        sourceFiles.push({
          file: path.relative(webSrc, full).split(path.sep).join("/"),
          text: readFileSync(full, "utf8"),
        });
      }
    }
  }
  walk(webSrc);
  const consumers = new Map();
  for (const name of SHARED_COMPONENT_NAMES) {
    const tagRe = new RegExp(`<${name}\\b`, "u");
    let files = 0;
    for (const source of sourceFiles) {
      if (COMPONENT_BY_FILE.has(source.file)) continue;
      if (tagRe.test(source.text)) files += 1;
    }
    consumers.set(name, files);
  }
  return consumers;
}

/**
 * 计算注册表结构指纹（能力族 + 导出 + 准入元数据 + 领域组合/待合并 + 存量快照摘要），
 * 写入生成文档供门禁校验：审批、状态、迁移或快照任一变化都必须重新生成文档。
 *
 * @returns {string} 12 位十六进制指纹。
 */
export function registryFingerprint() {
  const structure = {
    families: SHARED_COMPONENT_FAMILIES.map((family) => ({
      id: family.id,
      members: family.members.map((member) => ({ file: member.file, exports: [...member.exports] })),
    })),
    admission: SHARED_COMPONENT_RECORDS.map((record) => ({
      file: record.file,
      exports: [...record.exports],
      status: record.status,
      visual: record.visual,
      approvedBy: record.approvedBy,
      reviewRef: record.reviewRef,
      replaces: [...record.replaces],
      consumers: [...record.consumers],
      migration: record.migration,
    })),
    domainCompositions: DOMAIN_COMPOSITIONS.map((entry) => ({
      file: entry.file,
      exports: [...entry.exports],
      feature: entry.feature,
      status: entry.status,
      visual: entry.visual,
      approvedBy: entry.approvedBy,
      reviewRef: entry.reviewRef,
      composes: [...entry.composes],
      consumers: [...entry.consumers],
    })),
    pendingMerges: PENDING_MERGES.map((entry) => ({
      file: entry.file,
      exports: [...entry.exports],
      feature: entry.feature,
      status: entry.status,
      visual: entry.visual,
      approvedBy: entry.approvedBy,
      reviewRef: entry.reviewRef,
      consumers: [...entry.consumers],
      migration: entry.migration,
    })),
    snapshot: readSnapshotSummary(),
  };
  return createHash("sha256").update(JSON.stringify(structure)).digest("hex").slice(0, 12);
}

/** 生成文档中标记指纹的注释前缀。 */
export const REGISTRY_FINGERPRINT_PREFIX = "<!-- ui-framework-registry-fingerprint:";

/** 视觉归属的中文标签。 */
const VISUAL_LABELS = Object.freeze({
  none: "零视觉（结构/几何/纯组合）",
  owned: "拥有共享视觉",
  domain: "feature 私有视觉",
});

/**
 * 生成从 `docs/design/` 出发的相对链接。
 *
 * @param {string} target 仓库根相对路径（可带 #锚点）。
 * @returns {string} Markdown 链接目标。
 */
function designRelativeLink(target) {
  const index = target.indexOf("#");
  const filePart = index === -1 ? target : target.slice(0, index);
  const anchor = index === -1 ? "" : target.slice(index);
  const relative = path.posix.relative("docs/design", filePart);
  return `${relative.startsWith(".") ? relative : `./${relative}`}${anchor}`;
}

/**
 * 准入状态标签（文档展示用）。
 *
 * @param {object} record 准入记录。
 * @param {Map<string, string[]>} snapshot 存量快照。
 * @returns {string} 标签。
 */
function admissionStatusLabel(record, snapshot) {
  if (record.status === "deprecated") return "deprecated（拒绝 canonical，冻结消费）";
  if (record.status === "pending-merge") return "pending-merge（未准入，冻结消费）";
  if (record.status === "domain-composition") return "domain-composition（已批准）";
  const known = snapshot.get(record.file);
  const legacy =
    known !== undefined && record.exports.every((name) => known.includes(name));
  return legacy ? "canonical（存量豁免）" : "canonical（已批准）";
}

/**
 * 渲染 `docs/design/component-registry.md` 内容。
 *
 * @param {Map<string, number>} consumers 组件名 → 消费文件数。
 * @returns {string} Markdown 文本。
 */
export function renderRegistryDoc(consumers) {
  const snapshot = readSnapshotEntries();
  const lines = [];
  lines.push("# 共享组件注册表（UI 框架唯一清单）");
  lines.push("");
  lines.push(
    "本文是共享 UI 组件库的唯一权威清单：登记 `components/ui`、`components/layout`、`components/fields`、`components/patterns` 中允许存在的组件、所属能力族、准入状态、唯一职责与禁止重复规则；同时登记 feature 私有领域组合与未准入待合并组件。任何新增组件默认拒绝，必须经提案、独立对抗评审与 Lead 批准后才能出现在本表。",
  );
  lines.push("");
  lines.push(`<!-- ui-framework-registry-fingerprint:${registryFingerprint()} -->`);
  lines.push("");
  lines.push("## 1. 准入规则（默认拒绝）");
  lines.push("");
  lines.push(
    `1. **canonical 封闭**：每个能力族只能有一个 canonical 实现；新组件先进[组件准入流程](${designRelativeLink(ADMISSION_DOC_PATH)})，不是直接改本表。`,
  );
  lines.push(
    "2. **variant 优先**：同一角色的差异只能通过既有 canonical 的受控 variant（`variant`/`size`/`tone`/`data-*`）表达；新增同角色 canonical 由 `REG-10` 拒绝。",
  );
  lines.push(
    "3. **单用途不共享**：只有 1 个真实消费场景的视觉组件不得成为 canonical（`REG-09`），只能作为 feature 私有领域组合（零视觉）或合并进既有 canonical。",
  );
  lines.push(
    "4. **审批闭环**：非存量组件的 Registry 条目必须带 `status`/`approvedBy`/`reviewRef`/`replaces`/`consumers`；评审文档必须独立（作者 ≠ 评审人）、由 Lead 批准并给出组件级裁决，`REG-06`…`REG-08` 强制。",
  );
  lines.push(
    "5. **冻结与迁移**：审查未通过的组件登记为 `deprecated` 或 `pending-merge`，冻结新增消费（`REG-11`），并按 `migration` 完成合并/删除后从本表移除。",
  );
  lines.push(
    "6. **生成方式**：本文由 `node scripts/ui-framework-check.mjs --write-registry` 从 `scripts/ui-framework/component-registry.mjs` 生成；重命名/新增/删除/审批变化后必须重新生成，指纹不一致由 `REG-05` 拦截。",
  );
  lines.push("");
  lines.push("## 2. 共享组件（canonical / deprecated）");
  lines.push("");
  lines.push("| 能力族 | 组件（导出） | 准入状态 | 视觉归属 | 审批/评审 | 消费文件数 | 唯一职责 |");
  lines.push("|---|---|---|---|---|---|---|");
  for (const record of SHARED_COMPONENT_RECORDS) {
    const exportNames = record.exports.map((name) => `\`${name}\``).join("、");
    const consumerCount = record.exports.reduce((sum, name) => sum + (consumers.get(name) ?? 0), 0);
    const reviewCell =
      record.approvedBy === "legacy-grandfather"
        ? "存量豁免"
        : `[${record.approvedBy === ADMISSION_APPROVER ? "评审" : record.approvedBy}](${designRelativeLink(record.reviewRef)})`;
    lines.push(
      `| ${record.familyTitle} | ${exportNames} | ${admissionStatusLabel(record, snapshot)} | ${VISUAL_LABELS[record.visual] ?? record.visual} | ${reviewCell} | ${consumerCount} | ${record.role} |`,
    );
  }
  lines.push("");
  lines.push(
    "> 消费文件数是生成时快照，用于判断“是否真有第二个消费点”；canonical 的双场景门槛与冻结消费集合由 `component-admission.mjs` 的 `REG-09`/`REG-11` 强制。",
  );
  lines.push("");
  const deprecated = SHARED_COMPONENT_RECORDS.filter((record) => record.status === "deprecated");
  if (deprecated.length > 0) {
    lines.push("### 2.1 已拒绝 canonical（冻结新增消费，等待合并/删除）");
    lines.push("");
    for (const record of deprecated) {
      lines.push(`- **${record.exports.join("、")}**（\`${record.file}\`）：${record.migration}`);
    }
    lines.push("");
  }
  lines.push("## 3. feature 私有领域组合（已批准）");
  lines.push("");
  lines.push("| feature | 文件 | 导出 | 视觉归属 | 审批/评审 | 组合的已登记能力 | 消费文件 |");
  lines.push("|---|---|---|---|---|---|---|");
  for (const entry of DOMAIN_COMPOSITIONS) {
    lines.push(
      `| ${entry.feature} | \`${entry.file}\` | ${entry.exports.map((name) => `\`${name}\``).join("、")} | ${VISUAL_LABELS[entry.visual] ?? entry.visual} | [${entry.approvedBy} 评审](${designRelativeLink(entry.reviewRef)}) | ${entry.composes.map((name) => `\`${name}\``).join("、")} | ${entry.consumers.map((file) => `\`${file}\``).join("、")} |`,
    );
  }
  lines.push("");
  lines.push("## 4. 未准入待合并（冻结新增消费）");
  lines.push("");
  lines.push("| 文件 | 导出 | 裁决 | 原因与迁移去向 | 冻结消费方 |");
  lines.push("|---|---|---|---|---|");
  for (const entry of PENDING_MERGES) {
    lines.push(
      `| \`${entry.file}\` | ${entry.exports.map((name) => `\`${name}\``).join("、")} | 拒绝（pending-merge） | ${entry.migration} | ${entry.consumers.map((file) => `\`${file}\``).join("、")} |`,
    );
  }
  lines.push("");
  lines.push("## 5. 共享目录边界");
  lines.push("");
  lines.push("| 目录 | 允许内容 | 不允许内容 |");
  lines.push("|---|---|---|");
  lines.push(
    "| `components/ui` | 按钮与点击触发的唯一实现 | 卡片、表单字段、页面专属组件 |",
  );
  lines.push(
    "| `components/layout` | 页面骨架、内容块、行、切换器、状态、反馈、字段容器、面板、结构原语 | 业务数据获取、路由判断、页面专属变体 |",
  );
  lines.push(
    "| `components/fields` | 受控输入控件与字段编辑器 | 按钮族、页面布局、业务校验规则 |",
  );
  lines.push(
    "| `components/patterns` | 五类页面模板与确认流程 | 具体页面内容、单页专用结构 |",
  );
  lines.push(
    "| `features/<feature>/components` | 该 feature 私有的领域组合（零视觉或 feature 私有视觉）与未准入待合并组件 | 跨 feature 复用、第二套共享能力、反向依赖页面视觉模块 |",
  );
  lines.push("");
  lines.push("## 6. 门禁映射");
  lines.push("");
  lines.push("| 规则 | 拦截内容 |");
  lines.push("|---|---|");
  lines.push("| `REG-01` | 共享目录出现未登记组件文件 |");
  lines.push("| `REG-02` | 已登记共享组件新增未登记导出 |");
  lines.push("| `REG-03` | 注册表登记的文件已不存在或不再导出组件 |");
  lines.push("| `REG-04` | 共享组件 CSS Module 无组件导入（死样式/雷同样式残留） |");
  lines.push("| `REG-05` | 本文件缺失或注册表指纹不一致（未重新生成） |");
  lines.push("| `REG-06` | 新增组件文件/导出既不在存量快照、也没有准入记录（未审批即出现） |");
  lines.push("| `REG-07` | 准入记录缺字段、批准人不是 Lead、申报消费方不存在或未真实引用 |");
  lines.push("| `REG-08` | reviewRef 缺失/文档不可解析/作者自审/批准角色不符/组件级裁决不符 |");
  lines.push("| `REG-09` | canonical 组件拥有视觉却只有 1 个真实消费场景 |");
  lines.push("| `REG-10` | 新增 canonical 与既有 canonical 同角色（命名/导出/目录）且未声明 replaces |");
  lines.push("| `REG-11` | deprecated / pending-merge 组件被冻结清单外文件新消费 |");
  lines.push("| `REG-12` | 领域组合越界：自写视觉、跨 feature 视觉、反向依赖页面视觉模块、组合未登记能力 |");
  lines.push("| `REG-13` | 迁移闭环缺失：replaces 指向仍生效 canonical，或废弃组件没有迁移/复评说明 |");
  lines.push("| `TSX-06` | 页面/功能层新建第二套共享组件（命名后缀规则） |");
  lines.push("");
  lines.push("## 7. 存量基线豁免");
  lines.push("");
  lines.push(
    `存量组件（\`${ADMISSION_SNAPSHOT_PATH}\` 快照内、约 ${snapshot.size} 个组件文件）只豁免“逐组件重新提案”，不豁免结构规则；不在快照内的组件一律走准入流程，不得加入快照。快照由维护者用 \`--write-admission-snapshot\` 一次性生成，变更需 Lead 批准。`,
  );
  lines.push("");
  lines.push(
    "审批链、评审文档机器头、领域组合条件与违规处理见[组件准入规范](component-admission.md)；层权与属性白名单见[CSS 所有权规范](../architecture/implementation/css-ownership.md)；准入前审查要求见[设计系统实现契约](../architecture/implementation/design-system.md) §6.4。",
  );
  lines.push("");
  return lines.join("\n");
}

/**
 * 读取存量快照（文件 → 豁免导出）；缺失时返回空 Map。
 *
 * @returns {Map<string, string[]>} 快照。
 */
function readSnapshotEntries() {
  try {
    const raw = JSON.parse(readFileSync(path.join(REPO_ROOT, ADMISSION_SNAPSHOT_PATH), "utf8"));
    if (raw?.version !== 1 || typeof raw.components !== "object" || raw.components === null) {
      return new Map();
    }
    return new Map(
      Object.entries(raw.components)
        .filter(([, exports]) => Array.isArray(exports))
        .map(([file, exports]) => [file, exports]),
    );
  } catch {
    return new Map();
  }
}
