# 准入提案：物品详情模型/身份组件的视觉归属收口（ItemIdentity / ItemModelMedia / ModelEditSheet）

## 0. 基本信息

| 项 | 内容 |
|---|---|
| 提案人 | UI 收口实现 Agent（`ui-cleanup`） |
| 提案日期 | 2026-12-05（Asia/Shanghai；进度材料允许日期） |
| 组件名（导出） | `ItemIdentity`；`ItemModelMedia`、`ItemModelMediaView`、`ModelPreviewBoundary`；`ModelEditSheet`、`ModelEditSheetBody` |
| 目标文件路径 | `features/item/components/{ItemIdentity,ItemModelMedia,ModelEditSheet}.tsx`（+ 各自 feature 私有 Module） |
| 申请状态 | `domain-composition`（三项均为 item feature 私有装配层，不进入共享 UI 库） |
| 目标能力族 | 领域组合（identity 组合 / 媒体槽组合 / 编辑 Sheet 组合）；不新增能力族 |
| 关联评审 | 独立评审由 Lead 另行派发（作者 ≠ 评审人）；评审前轮记录见 `REVIEW-100-retroactive.md` §3.17–§3.20 |

> 本提案是「迁移设计」提案：当前实现仍为 `pending-merge`（冻结新增消费），本波只提交设计与自评，
> 不实施视觉迁移。视觉迁移与结构收敛在后续 item 视觉归属波（审计 T4）执行；实现完成并通过独立
> 评审 + Lead 批准后，才允许把 Registry 状态改为 `domain-composition`。在此之前 `consumers`
> 清单保持冻结，不得新增消费。

## 1. 职责唯一性（逐组件）

### 1.1 ItemIdentity

- 一句话职责：把「这是哪件物品、现在什么状态」放在首屏唯一位置（主媒体槽 + 标题 + 元信息 + 收藏）。
- 明确不负责：照片写操作（`ItemPhotoGallery`）；3D 渲染（调用方传入的 `modelMedia`）；位置/库存/历史分区；页面级导航与壳层。
- 与现有组件的职责差异：`CardSection` 是通用卡片容器，不表达身份层级；`SettingsRow` 表达设置行；`Badge`/`Button` 是行内原子。本组件是页面首屏的**领域装配**，只需要组合这些 canonical。
- 如果拿掉它：物品详情需要页面内重写「主媒体切换 + 标题层级 + 元信息 + 收藏」的装配与长按入口，会和 `ItemPhotoGallery` 的写入口再次耦合（这正是当前反向依赖的成因）。

### 1.2 ItemModelMedia

- 一句话职责：在主媒体固定比例槽内展示物品当前三维外观（绑定模型 / 推荐只读封面 / 默认外观 / 失败态）。
- 明确不负责：任何写操作与设置控件；状态摘要与外观值（由详情页模型摘要区承担）；照片区；媒体槽比例/填充（共享 `MediaStage`）；模型 IR 查询（`ItemPreview` 内部完成）。
- 与现有组件的职责差异：`MediaStage` 只提供固定比例几何；`ItemPreview` 只渲染 3D；`Badge`/`StatePanel` 只提供状态视觉。本组件是「媒体槽 + 只读模型状态」的领域装配。
- 如果拿掉它：主媒体槽需要页面直接拼 `ItemPreview` + 推荐封面 + 失败边界 + 状态徽标，模型展示分支会重新散落到页面。

### 1.3 ModelEditSheet

- 一句话职责：物品模型所有编辑能力（绑定/更换/推荐确认/颜色/大小/朝向/保存/回退/生成）的唯一 Sheet。
- 明确不负责：写操作编排与状态机（`useItemModel`）；详情页主媒体与摘要；模型目录检索（`ModelPickerSheet`）；全局反馈（页面反馈条）。
- 与现有组件的职责差异：`Sheet` 是骨架；`SheetSection`/`FieldGroup` 是区块与字段结构；`Slider` 是受控滑杆；`ActionBar` 是底部操作区。本组件是领域状态到这些 canonical 的装配，并用 `Badge`（状态徽标）与 `StatePanel`/`Button`（失败与重试）替代自建视觉。
- 如果拿掉它：详情页会重新内联滑杆/色板/保存/回退/绑定分支（093 已确认这条路径会让展示与设置再次混在一起）。

## 2. 与现有组件的重叠分析

| 既有组件 | 重叠点 | 差异点 | 为什么不能直接复用/扩展 |
|---|---|---|---|
| `CardSection` | 卡片标题 + 内容容器 | ItemIdentity 是整页首屏装配，不只是卡片内容 | 扩展 CardSection 会引入页面语义（媒体槽/长按/收藏），违反 canonical 单一职责 |
| `MediaStage` | 固定比例媒体槽 | ItemModelMedia 负责槽内 3D/推荐/失败分支 | 槽位是纯几何原语，不能承载模型领域状态 |
| `ItemPreview` | 3D 渲染 | 组合推荐封面、失败边界与状态徽标 | ItemPreview 只渲染外观，不应知道推荐/绑定状态文案 |
| `Sheet` | 底部面板骨架 | ModelEditSheet 组合状态机与编辑控件 | Sheet 不承载领域状态与写操作 |
| `SheetSection` / `FieldGroup` | 区块标题与字段结构 | ModelEditSheet 用它们组织编辑表单 | 现有实现已部分重合，迁移后由 canonical 承担结构，本组件只保留状态与动作编排 |
| `Badge` / `StatePanel` / `Button` | 状态徽标、失败态、重试/保存按钮 | ItemModelMedia 自建状态徽标与失败态（当前违规点） | canonical 已覆盖这些角色；迁移后必须改用它们，不得保留第二套视觉 |
| `SettingsRow` | 只读事实行 | 摘要区已由详情页用 CardSection/SettingsRow 组合（`ItemModelSummary` 已删除） | 本提案不再包含摘要组件 |

- 同角色检索：`components/layout` 与 `features/item/components` 中无第二个 identity/media/edit-sheet 组件；`ItemModelPanel` 已于 093 拆分中删除并被 `ModelEditSheet` 吸收。
- 是否存在「同一角色第二个 canonical」风险：否。三项均申请 `domain-composition`（feature 私有），不申请 canonical，因此不构成共享层第二实现。
- 是否可用既有 canonical 的 variant 表达：否。差异来自**领域装配与状态机**，不是同一控件的视觉变体；可复用的部分已经逐项收敛为 canonical（见 §5/§7）。

## 3. 为什么不能扩展 canonical

- 尝试过的扩展方案：
  - 扩展 `MediaStage` 增加「推荐/失败/默认外观」分支 → 会让纯几何原语依赖模型领域状态，且其他媒体槽消费方无此语境；
  - 扩展 `CardSection` 增加身份块语义 → 页面名/路由/领域字段会进入共享 API；
  - 让 `Sheet`/`SheetSection` 直接承担模型编辑状态机 → 共享骨架反向依赖 feature 数据层。
- 扩展会引入的退化：共享组件 API 膨胀（单页专属参数）、状态矩阵不可维护、a11y 契约冲突（例如 3D 预览错误边界只适用于模型媒体槽）。
- 结论：扩展不可行。按「领域组合 = 零视觉/feature 私有视觉 + 只组合已登记能力」处理，把职责留在 `features/item/components`。

## 4. 消费方（真实场景）

| # | 消费文件（相对 `apps/web/src`） | 场景描述 | 是否已存在 | 引用方式 |
|---|---|---|---|---|
| 1 | `screens/ItemDetail.tsx` | 物品详情首屏身份块；模型主媒体槽；模型管理 Sheet | 是 | JSX（`<ItemIdentity/>`、`<ItemModelMedia/>`、`<ModelEditSheet/>`） |
| 2 | `features/item/components/ModelEditSheet.tsx` | 复用 `ModelPreviewBoundary` 承载 Sheet 内预览失败边界 | 是 | import `ModelPreviewBoundary` |

- 领域组合补充：所属 feature `item`；消费方为 `screens/`（页面）与同 feature 组件，满足领域组合归属。
- 三项均不满足 canonical 的「≥2 个真实消费**文件**且拥有视觉」中的多场景门槛（ItemIdentity/ModelEditSheet 仅 1 个页面消费，且拥有领域视觉），因此只能申请 `domain-composition`。

## 5. variant 设计

本提案不新增共享 variant。领域组合内部的受控属性保持现状：

| 受控属性 | 取值 | 语义 | 默认值 | 是否会被单页使用 |
|---|---|---|---|---|
| `ItemIdentity.modelMedia` | ReactNode | 主媒体槽的模型视图 | 必填 | 是（详情页传 `ItemModelMedia`） |
| `ItemIdentity.defaultMode` | `photo` / `model`（由 `ItemMediaSwitch` 内部控制） | 媒体默认视图 | 有照片看照片 | 是 |
| `ItemModelMedia.model` | `ItemModelController` | 读取只读展示字段 | 必填 | 是 |
| `ItemModelMediaView.*` | 纯展示 props | 供组件测试直接渲染 | — | 测试 |
| `ModelEditSheet.model` | `ItemModelController` | 读取状态机与动作 | 必填 | 是 |
| `ModelEditSheetBody.*` | 纯展示 props | 供组件测试直接渲染 | — | 测试 |

- 视觉差异只来自 token/数据属性，不允许页面覆盖类名：**是**（迁移后视觉类全部落 feature 自有 Module，页面不覆盖）。
- 是否新增 `className`/`style` 逃生口：否。

## 6. API 契约（迁移前后保持不变）

- `ItemIdentityProps`：`item: ItemDTO`、`tree?: LocationTreeResponse`、`canWrite`、`online`、`onFeedback`、`onToggleFavorite`、`favoriteDisabled`、`favoriteReason`、`longPressHandlers?`、`modelMedia: ReactNode`。
- `ItemModelMedia({ model: ItemModelController })`；`ItemModelMediaView({ status, preview, recommendation, previewFailed, previewKey, onPreviewError, onRetryPreview })`。
- `ModelEditSheet({ open, item, model, online, onClose, onFeedback })`；`ModelEditSheetBody` 为纯展示 props（见实现）。
- 状态与行为：全部受控；写操作只经控制器；`ItemModelMedia` 不做查询与写。
- 失败方式：3D 渲染失败由 `ModelPreviewBoundary` 兜住并通过回调暴露，不吞错、不伪造模型；模型数据缺失时 `ItemModelMedia` 返回 null 由页面加载态承担。
- 副作用与并发：无额外副作用；写操作的幂等/版本化由 `useItemModel` 与数据层负责。

## 7. 视觉与字号、间距归属（迁移目标）

- 视觉归属：`domain-composition` + `visual: "domain"`，视觉只落 `features/item/` 自有样式。
- 迁移方式：
  1. 新建 `features/item/components/ItemIdentity.module.css`：从 `components/screens/ItemDetail.module.css` 搬入 `title`、`qty`、`metaItem`、`metaLabel`、`metaTags` 5 类；
  2. 新建 `features/item/components/ItemModelMedia.module.css`：搬入 `panelStage`、`panelStatus`、`panelPlaceholder`、`panelFailed`、`panelRecommendImage` 5 类；状态徽标改用 `Badge`、失败态改用 `StatePanel`（或 `Button` + 状态文案，按 `StatePanel` 的 kind 选择），媒体只铺满 `MediaStage`；
  3. 新建 `features/item/components/ModelEditSheet.module.css`：搬入 `panelStage`、`panelStatus`、`panelNote`、`panelPlaceholder`、`panelRecommendImage`、`panelFailed`、`panelControls`、`panelLabel`、`panelSwatches`、`panelDivider`、`panelValue`、`panelReason`、`panelError` 12 类；
  4. 结构收敛：`ModelEditSheet` 内区块改 `SheetSection`，字段组改 `FieldGroup`，滑杆行保持 `Slider`（共享受控控件），不再从 `components/screens/**` 导入视觉；
  5. 删除 `components/screens/ItemModel.module.css` 中仅被 item feature 使用的类（确认无其它消费后方可删除；页面 Module 归页面所有）。
- 是否新增样式文件：是（3 个 feature 私有 Module）；层级声明 `@layer components`，owner 标注为 item feature。
- 消费的 token 清单：颜色 `--surface`/`--surface-2`/`--accent`/`--accent-soft`/`--danger`/`--label*`/`--separator`；字阶 `--type-badge`/`--type-caption`/`--type-field-label`/`--type-value`/`--type-page-title`；间距 `--sp-*`；圆角 `--r-lg` 与既有半径 token；阴影 `--shadow-sm`。不新增 token。
- 间距归属：组内间距由 `Stack`/`FieldGroup` 提供；Sheet 区块间距由 `SheetSection` 提供；页面不留私有 margin 规则。
- 字号角色：标题 `--type-page-title`；状态 `--type-badge`；说明/错误 `--type-caption`；字段标签 `--type-field-label`；值 `--type-value`。
- 页面/feature 是否可能通过 className 覆盖：否（不提供逃生口）。

## 8. 状态与无障碍

| 状态 | 视觉 | 行为 | 可访问性 |
|---|---|---|---|
| loading | 主媒体槽空/骨架（页面加载态承担） | 不渲染假数据 | `ItemModelMedia` 返回 null，页面 `PageState` 播报 |
| empty（未绑定/无推荐） | 默认外观 + 「默认外观」徽标 | 只读 | 徽标文本可读；`role=status` 由共享 Badge 语义承担 |
| error（预览失败） | 失败态 + 重试按钮 | 重试重挂 `ItemPreview` | `role=alert`；重试按钮 44pt |
| disabled/readonly | 控件禁用 + 原因行 | 值保留、原因可读 | 原因与控件 `aria-describedby` 关联（Sheet 内） |
| 推荐（未绑定） | 推荐封面 + 「推荐 · 未绑定」 | 只读，不自动绑定；确认只在 Sheet | 文案说明「不会自动绑定」 |

- 键盘操作路径：Sheet 内 Tab/Enter/Space/Esc 由共享 `Sheet`/`use-modal-overlay` 提供；滑杆方向键由受控 `Slider` 提供。
- 读屏名称与角色：`Sheet` 标题 `aria-labelledby`；状态徽标文本；颜色 swatch 的 `aria-label` 保留；收藏按钮可见文案。
- 命中区：全部 ≥44pt，由共享按钮/开关/Slider 的 L1 命中区承担；色板圆点保持 44pt 命中区（`layout-invariants.css` 已有 `.model-swatch` 规则）。
- 对比度：沿用 `label`/`label-2`/`label-3` 与语义色，标准档 AA。
- 减少动效：统一由 `MotionConfig`/`prefers-reduced-motion` 降级，组件不写第二套分支。

## 9. 旧实现删除与迁移（替代旧实现时必填）

- `replaces` 清单：本提案不替代新的 canonical；被删除的 `ItemModelSummary` 已作为独立 delete 项完成（不在本提案内）。三项自身从 `pending-merge` 迁往 `domain-composition`，不是「替代旧实现」，因此 `replaces` 为空。
- 旧实现当前状态：文件均存在、Registry `pending-merge`、消费方冻结（`screens/ItemDetail.tsx` 等已登记）。
- 调用方迁移步骤（实施波执行）：
  1. 新增 3 个 feature 私有 Module 并搬迁视觉类；
  2. 把 `ItemModelMedia` 的状态徽标/失败态改用 `Badge`/`StatePanel`，媒体改铺满 `MediaStage`；
  3. 把 `ModelEditSheet` 的区块/字段结构改用 `SheetSection`/`FieldGroup`；
  4. 删除对 `components/screens/**.module.css` 的 import，跑门禁确认反向依赖为 0；
  5. 独立评审 + Lead 批准后，Registry 状态改 `domain-composition`、`visual: "domain"`、更新 `consumers`。
- 旧文件删除方式：不删除组件文件（领域组合继续存在），只删除反向依赖与重复视觉。
- 迁移完成前如何冻结新增消费：保持 `consumers` 固定清单（当前 3 项记录），REG-11 强制。

## 10. 测试与验收

- 组件测试：`ItemModelMedia.test.tsx`（只读、推荐、失败/重试、无设置控件）；`ModelEditSheet.test.tsx`（已绑定/未绑定/推荐/只读四态 + 草稿映射）；`screens/ItemDetail.test.tsx`（摘要只读事实、主媒体默认 3D）。
- 集成证据：`.51` 预览或本机真实 API 栈点验物品详情（主媒体切换/推荐/失败重试/模型管理 Sheet）。
- 可执行验收命令（迁移完成后）：
  - `bash infra/prod/scripts/ops.sh test --profile fast --scope apps/web`（相关 unit 0 failed）
  - `node scripts/ui-framework-check.mjs --selftest` + `--baseline`（REG-06/07/08/11/12/13 通过、新增 0）
- 预期门禁影响：REG-12（domain 视觉只允许 feature 自有 CSS、composes 只含已登记能力）；REG-11（冻结消费不新增）；REG-13（无 replaces）；REG-09 不再适用（domain 不要求多消费）。

## 11. 作者自检清单

- [x] 已检索注册表与代码，确认无等价 canonical（本提案不申请 canonical）
- [x] 消费方为真实源码文件（`screens/ItemDetail.tsx`、`features/item/components/ModelEditSheet.tsx`）
- [x] 不新增共享组件；视觉差异由 feature 私有 Module 表达，未引入页面专属共享 prop
- [x] 领域组合迁移后不导入 `components/screens/**`；现状反向依赖作为迁移项列明
- [x] 视觉/字号/间距归属已写清，未新增无法复用的 token
- [x] 状态矩阵、a11y、44pt 命中区、对比度已给出
- [x] 不涉及替代旧 canonical，`replaces` 为空；迁移完成前冻结消费
- [x] 本提案未自我评审：独立评审由 Lead 另行派发（见 `REVIEW-item-visual-ownership-selfcheck.md` 的自评草案，不作为放行依据）
