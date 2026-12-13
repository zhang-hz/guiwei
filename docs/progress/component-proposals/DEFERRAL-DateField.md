# DateField 冻结与延后决策（本版本不迁移）

- 日期：2026-12-05（Asia/Shanghai）
- 类型：进度型决策记录（组件准入 C 项 / 审计 T6）
- 结论：**本版本继续冻结 `DateField`，不新增消费、不迁移原生日期输入、不修改 Registry 状态**；
  迁移计划只登记、不执行。
- 关联：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)、
  [UI 剩余收口审计](../ui-final-audit.md) §1.2 C、§6.2 L-2

## 1. 当前事实

| 项 | 事实 |
|---|---|
| 组件 | `components/fields/DateField.tsx`（124 行），共享位、视觉自有 |
| Registry 状态 | `deprecated`（`component-admission-data.mjs` 的 `DateField` 记录）；冻结新增消费 |
| 真实消费方 | `features/item/components/AddItemFormFields.tsx` 一个文件（同一新增物品表单内 3 处：购入日/到期日/提醒日）。按准入口径「同一表单不算两个场景」，真实场景 = **1** |
| 能力 | 原生 `input[type=date]` + `.field-affix` 外壳 + 日历/清除动作；值契约 `YYYY-MM-DD`；支持 min/max/disabled/invalid |
| 门禁 | TSX-04（原生控件）基线冻结 393 条；DateField 不在新增违规中（`ui-framework --baseline` 新增 0） |

## 2. 为什么本版本延后

1. **未达到 canonical 门槛**：视觉组件 canonical 需要 ≥2 个真实消费场景（`component-admission.md` §3.2），当前只有 1 个；三个可选方案（迁第二场景后重提 canonical / 降为 item feature 私有 / 并入 `FormField` 日期变体）都需要跨多文件迁移与重新评审，不属于 0.8.10 收口范围。
2. **原生日期输入面广、迁移风险高**：全仓仍有 7 个文件 13 处原生 `<input type="date">`（见 §3），分布在 item/borrow/inventory/admin 四个域。逐个替换需要验证清除/最小最大/只读/移动端选择器等能力等价，属于功能面改动，不是纯样式收口。
3. **与正在收口的波次冲突**：item 域（`ItemEditSheet`、`AddItemLots`）刚经历交互重排（093/095 波）与 shape 删除波；borrow/inventory/admin 也各有进行中的测试债务。此刻迁移会扩大写域与回归面。
4. **冻结不产生新增违规**：TSX-04 是存量冻结基线，本版本验收口径是「新增 0、基线不扩」，继续冻结完全满足；不影响用户可见功能与 0.8.10 发布。
5. **评审意见允许延后**：REVIEW-100 对 DateField 的结论是「出现第二个真实消费场景后复评」；本次 UI 收口任务的用户决策是「不清理存量、只收口组件准入的非功能项」，因此复评顺延到后续版本。

## 3. 原生日期输入迁移清单（7 文件 13 处；仅登记，不在本版本执行）

| # | 文件（相对 `apps/web/src`） | 行 | 域 | 迁移备注 |
|---|---|---|---|---|
| 1 | `features/borrow/components/BorrowSheet.tsx` | 229 | borrow | **建议首迁**：非 item 域，能力等价（日期 + 清除），可作为 DateField 第二真实场景 |
| 2 | `features/inventory/components/LotManageSheet.tsx` | 170 | inventory | 批次到期日；建议第二批 |
| 3 | `features/inventory/components/InventoryPanel.tsx` | 481 | inventory | 库存流水筛选日期；建议第二批 |
| 4 | `features/item/components/ItemEditSheet.tsx` | 321 | item | 购入日 |
| 5 | `features/item/components/ItemEditSheet.tsx` | 334 | item | 到期日 |
| 6 | `features/item/components/ItemEditSheet.tsx` | 349 | item | 提醒日 |
| 7 | `features/item/components/AddItemLots.tsx` | 208 | item | 批次到期日 |
| 8 | `admin/views/items/ItemEditorFields.tsx` | 281 | admin | 购入日（管理台） |
| 9 | `admin/views/items/ItemEditorFields.tsx` | 293 | admin | 到期日（管理台） |
| 10 | `admin/views/items/ItemEditorFields.tsx` | 308 | admin | 提醒日（管理台） |
| 11 | `admin/views/items/NewItemDialog.tsx` | 133 | admin | 购入日 |
| 12 | `admin/views/items/NewItemDialog.tsx` | 145 | admin | 到期日 |
| 13 | `admin/views/items/NewItemDialog.tsx` | 154 | admin | 提醒日 |

> 行号取自当前工作树（2026-12-05）；实施时以实际文件为准。此外 `components/fields/DateField.tsx:90` 自身是原生控件封装，不计入迁移对象。

## 4. 后续迁移计划（不做时间承诺，按依赖排序）

1. **能力对照**：逐项核对 DateField 与 13 处原生控件的 API 差距（`min`/`max`/`disabled`/`invalid`/`ariaLabel`/`testId`/清除语义/空值映射 null/移动端选择器）。缺口先用受控属性补齐，禁止在页面层写覆盖样式。
2. **先取第二真实场景**：迁移 `BorrowSheet`（borrow 域）与 `LotManageSheet`（inventory 域），使真实消费文件 ≥2；这是重提 canonical 的必要条件（`component-admission.md` §3.2）。
3. **再迁移 item/admin 剩余 11 处**：优先 item 表单（与 `FormField` 同排），管理台按表格表单语境最后处理。
4. **收缩基线**：每迁移 1 处，TSX-04 计数只降不升；全部完成后按 `--update-baseline` 的只降规则收缩，不得扩基线。
5. **重走准入**：以「DateField 第二真实场景已成立」为前提写新提案（或按评审结论并入 `FormField` 日期变体）；独立评审 + Lead 批准后更新 Registry 为 `canonical`，或按拒绝结论降为 item feature 私有并删除共享位。
6. **验收**：`ops test --profile fast --scope <改动路径>` 相关 unit PASS；`pnpm -w typecheck`/`build` PASS；`node scripts/ui-framework-check.mjs --selftest` + `--baseline` 新增 0；borrow/inventory/item/admin 四处日期字段在真实 API 栈点验（设置/清除/边界/只读）。

## 5. 本版本边界（明确不做）

- 不修改 `DateField.tsx`/`DateField.module.css`；
- 不迁移任何原生日期输入（13 处保持原样）；
- 不新增 DateField 消费方（REG-11 冻结）；
- 不改变 Registry 状态（保持 `deprecated`）；
- 不改 TSX-04 基线。
