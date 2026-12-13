<!-- admission-review: proposal=docs/progress/component-proposals/PROPOSAL-item-visual-ownership.md; author=ui-cleanup; reviewer=admission-review; approvedBy=Lead -->

# 独立对抗评审：物品详情模型/身份组件（ItemIdentity / ItemModelMedia / ModelEditSheet）

> 本文件由独立评审人（`admission-review`，非提案作者、未修改被评审组件代码）出具。
> 机器头中的 `approvedBy=Lead` 是评审文档格式要求的批准角色；**Lead 签署前不得据此变更 Registry**。
> 本评审的对象是「当前实现 + 提案的迁移设计」；机器裁决按当前实现与 Registry 现状给出 `merge`（维持 `pending-merge`），
> 不是对提案目标态的实现放行。T4 迁移落地后必须另出 `verdict=pass` 的复审（可继续由本人执行，作者仍不得自审）。

## 0. 评审信息

- 提案：`docs/progress/component-proposals/PROPOSAL-item-visual-ownership.md`（作者：UI 收口实现 Agent `ui-cleanup`）
- 作者自评：`docs/progress/component-proposals/REVIEW-item-visual-ownership-selfcheck.md`（文件自述「非独立评审」，不含机器头与裁决行；本评审未采信其结论，逐项重新取证）
- 被评审实现（均在未提交工作树内）：
  - `apps/web/src/features/item/components/ItemIdentity.tsx`（162 行）
  - `apps/web/src/features/item/components/ItemModelMedia.tsx`（146 行）
  - `apps/web/src/features/item/components/ModelEditSheet.tsx`（393 行）
- 关联登记：`docs/design/component-registry.md` §4 三条 `拒绝（pending-merge）`（第 105–107 行）；`scripts/ui-framework/component-admission-data.mjs` `PENDING_MERGES`（第 296–336 行）
- 评审依据：提案与自评、上述源码与消费方/测试、Registry、`component-admission.mjs` REG-07/08/11/12 实现、PAT-ZONE-01、CSS 所有权规范
- 限制：按任务卡**未运行** `ops test`、`node scripts/ui-framework-check.mjs`、typecheck/build/浏览器验证；所有结论为静态审阅，证据快照见 `.artifacts/component-admission-review/`（下文以「证据目录 01–06」引用）。最终门禁与运行时验收仍以实际命令结果为准。

### 0.1 结论摘要

| 组件 | 当前实现 | 提案迁移设计 | 机器裁决 | Lead 批准建议 |
|---|---|---|---|---|
| `ItemIdentity` | **不通过**：反向依赖页面视觉模块 + 身份块布局仍由页面全局 CSS 所有 + 展示区含持久化写操作（收藏）与「管理照片」设置入口 | 方向正确但**不完整**：未覆盖 `styles/item.css` 的 14 个页面全局类；泛型 Chip 角色未收敛；测试空白 | `merge` | **不批准**变更 Registry；提案按 §4.3 修改后再作为 T4 输入 |
| `ItemModelMedia` | **不通过**：反向依赖页面视觉模块；槽内自建状态徽标/失败态与 Badge/StatePanel 角色重复；两个能力族（媒体视图 + 渲染错误边界）挤在同一文件 | 方向正确但**契约未收敛**：Badge/StatePanel 二选一未定、状态与 a11y 语义与提案描述不符 | `merge` | 同上 |
| `ModelEditSheet` | **不通过**：反向依赖页面视觉模块 + 内联视觉 style（门禁会命中）+ 使用非 canonical 的 `Slider`；只读态滑杆未禁用；与主媒体重复一份预览/状态/失败实现 | **不可实施**：内联色板 style 未处置（REG-12 必命中）、`Slider`/`SliderField` 自相矛盾、`composes` 字段缺失且按现导入无法通过 REG-12 unknown-compose | `merge` | 同上 |

**总体**：三项当前均不满足 `domain-composition` 条件（REG-12 + 状态/a11y + 测试），且提案只是设计稿；现在批准状态变更会在门禁直接失败（见 §4.1）。按任务要求，这不是「看起来通过」的空洞结论——本评审建议 **不批准 Registry 变更**，同时把边界清楚的 8 项必改点作为 T4 实施前置。

**与作者自评的主要分歧**：自评文件 §3 称「对提案目标态，R1–R14 中除 R10 外均不成立」；本评审不同意这一点——目标态在 **R5（ModelEditSheet 内联视觉）、R7（状态/失败/滑杆/色板未收敛）、R8（a11y 与只读态契约）、R12（页面 CSS 归属）** 仍有成立项（见 §2、§3 的 O-系列）。自评的「目标态判断」是设计意图，不是对可实施契约的证明。

## 1. 评审前复核

| 项 | 结果 | 证据 |
|---|---|---|
| 提案字段完整（无空缺/占位符） | **否** | 缺 `feature`/`composes`/`consumers` 的最终登记值（`docs/design/component-admission.md` §7.1 第 81–94 行；门禁 `component-admission.mjs:508-519` 强制）；§4 只列 2 行消费方且第 2 行对应 `ModelPreviewBoundary` 而非媒体场景；§6 缺组合约束（`ItemModelMedia` 必须在 `MediaStage`/`ItemMediaSwitch` 内）；§8 状态矩阵与实现不符（见 §3.2/§3.3） |
| 与既有 canonical 的重叠分析可复现 | **部分** | 覆盖 CardSection/MediaStage/Sheet/FieldGroup/Badge/SettingsRow 的职责差异，但**漏** `SliderField`（滑杆 canonical）、`ColorPicker`（颜色选择 canonical）、`Chip`（标签 canonical）、`StatePanel` 的具体用法；`DetailPage` 模板未比较。证据目录 03 |
| 消费方是真实源码文件（逐个打开确认引用） | **是** | `screens/ItemDetail.tsx:62,67,68,490,492,656`；`features/item/components/ModelEditSheet.tsx:41,123`（仅 `ModelPreviewBoundary`）。证据目录 05 §1 |
| 单消费视觉组件（REG-09 风险） | 不适用于 domain-composition；若按 canonical 申请则成立 | ItemIdentity/ModelEditSheet 各 1 个真实消费文件；ItemModelMedia 的媒体场景也仅 1 个（第二消费方只消费边界导出） |
| 同角色命名/导出/目录冲突（REG-10 风险） | **否** | 三个导出名不含 `PAGE_DUPLICATE_COMPONENT_PATTERN` 角色后缀（`component-registry.mjs:52-53`；`ModelEditSheet` 的 `Sheet` 不在该正则内）。`ItemMediaSwitch` 的 TSX-06 命名债另计（不属于本三项） |
| 领域组合是否越界（REG-12 风险） | **是（三项）** | 现状分别 import `components/screens/ItemDetail.module.css` / `ItemModel.module.css`；`ModelEditSheet` 另有内联视觉 style。证据目录 02 §4、§3 |
| 迁移闭环（REG-13 风险） | 不适用 | `replaces` 为空、不替代旧 canonical；本项退出路径是「反向依赖清零 + 重评」，不是替换 canonical |
| 作者独立性与自审（R10） | **成立（流程未闭环）** | 自评文件明确不是独立评审；本文件补齐独立评审。但 Lead 尚未签署批准，届时仍需按 §7.2 机器格式签署 |

## 2. 拒绝理由候选逐项判定（R1–R14，三个组件分别判定）

> 判定口径按 `REVIEW-TEMPLATE.md` §2：任一候选成立 → 结论 `reject`；可保留现有实现止血 → `merge`/`delete`；不设「有条件通过」。
> 本次三项均按 `domain-composition` 路径审查（不是 canonical 路径，故 R2/R4 的「多消费」门槛不适用）。

| # | 拒绝理由候选 | ItemIdentity | ItemModelMedia | ModelEditSheet | 证据 |
|---|---|---|---|---|---|
| R1 | 既有 canonical 已覆盖该角色，差异可用 variant 表达 | 不成立（无等价 identity 装配；但 Chip 子角色被 canonical 覆盖——见 O4） | 不成立（无模型媒体视图 canonical；子角色 Badge/StatePanel 覆盖——见 O2） | 不成立（无模型编辑 Sheet canonical；子角色 Slider/ColorPicker/Badge 覆盖——见 O2/O3） | 证据目录 03；Registry 第 26–66 行 |
| R2 | 单消费视觉组件（真实消费 <2 且拥有视觉） | 不适用（domain 不要求多消费；canonical 路径会成立） | 不适用（同上） | 不适用（同上） | `component-admission.md` §2 第 18–20 行；§4 第 39–49 行 |
| R3 | 把页面 DIY 结构原样搬进共享目录换名，未消除重复 | 不成立（未进共享目录；但页面 CSS 依赖未切断——见 O1） | 不成立（未进共享目录；视觉重复见 O2） | 不成立（未进共享目录；与主媒体重复见 O7） | 无共享目录文件；Registry §4 |
| R4 | 只服务单页面/单条业务流的领域视觉或页面语义进入共享 API | 不成立（domain 定位即单 feature；API 无页面名/路由） | 不成立（同上） | 不成立（同上） | 三个文件的 Props 接口 |
| R5 | 领域组合自写视觉体系（新 token/颜色/字排/内联视觉 style） | 不成立（无内联 style、无新 token；但视觉来自页面 Module——并入 O1） | 不成立（无内联 style、无新 token；自建徽标/失败态视觉——并入 O2） | **成立** | `ModelEditSheet.tsx:233` `style={{ background: color }}`；门禁 `component-admission.mjs:79,845-847`；冻结基线 `ui-framework.baseline.json` 已记 `ModelEditSheet.tsx` TSX-01:1 |
| R6 | 反向依赖页面视觉模块 `components/screens/**` | **成立** | **成立** | **成立** | `ItemIdentity.tsx:29`；`ItemModelMedia.tsx:28`；`ModelEditSheet.tsx:42`（REG-12 依据 `component-admission.mjs:826-843`）。另有页面全局样式依赖：ItemIdentity（O1） |
| R7 | 与既有 canonical 职责重叠但 API 不可复用、且无删除/迁移计划 | 不成立主角色；Chip 子角色见 O4（有收敛路径） | **成立**：状态/失败态与 Badge/StatePanel 重叠，提案只给「改用 Badge/StatePanel」方向，未定尺寸/浮标/动作契约 | **成立**：`Slider`→`SliderField`、色板→`ColorPicker`、状态/失败→`Badge`/`StatePanel` 三处重叠均未在提案收敛，且与 Registry 迁移文本（`SliderField`）自相矛盾 | Registry 第 31/42/59/65 行；`ModelEditSheet.tsx:24,224-241`；证据目录 03 |
| R8 | 状态矩阵、无障碍、44pt 命中区、对比度、减少动效缺项 | **成立**：收藏禁用原因只在 disabled 按钮的 `title` 上（不可聚焦、不可读屏）；无 `aria-describedby`；Badge 无 `role=status`；无测试 | **成立**：状态徽标无 `role`/`aria-live`；提案称「role=status 由共享 Badge 承担」与 `Badge.tsx` 实现不符；「不会自动绑定」文案不在主媒体 | **成立**：`Slider`（`Overlays.tsx:223-256`）无 `disabled`/`aria-valuetext`/完整键盘契约，只读态滑杆仍可修改草稿，与提案 §8「控件禁用」矛盾 | `ItemIdentity.tsx:135-146`；`ItemModelMedia.tsx:113-120`；`Badge.tsx:43-53`；`ModelEditSheet.tsx:244-273`；`ModelEditSheet.test.tsx:131-145` |
| R9 | 消费方证据不实（申报文件不引用组件/用测试或出口文件充数） | 不成立 | 不成立（证据真实，但第二消费方只对应 `ModelPreviewBoundary` 导出，不能计作媒体第 2 场景；登记时须写清） | 不成立 | 证据目录 05 §1；`ItemDetail.tsx:490,492,656`；`ModelEditSheet.tsx:41,123` |
| R10 | 作者自审、无独立评审、无 Lead 批准或无提案 | **成立（流程层面）**：提案存在；自评不是独立评审，Lead 未签署；本文件补齐独立评审，但 Lead 批准仍待完成 | 同左 | 同左 | 自评文件第 1–9 行；本文件 §6 |
| R11 | 命名同角色词元/后缀/同名文件冲突，未声明 `replaces` | 不成立 | 不成立 | 不成立 | `component-registry.mjs:52-53` 后缀正则 |
| R12 | 视觉/字号/间距归属越级（页面层写视觉、组件层写页面节奏、新增无法复用 token） | **成立**：组件的布局与节奏仍由 `styles/item.css`（owner=页面、`@layer pages`）承担，迁移只计划搬 5 个 Module 类（O1） | 部分成立：布局在 `features/item/model-panel.css`（feature 文件但头部标注 owner=页面/层 pages），归属标注与 domain 视觉声明不一致（O1） | **成立**：内联色板视觉 + `model-swatch` 全局类直写 + 页面 Module 视觉混杂（O2/O3） | `styles/item.css:1,47-136`；`features/item/model-panel.css:1-2`；`ModelEditSheet.tsx:229-240`；`css-ownership.md` L3/L4 |
| R13 | 替代旧实现但旧文件未废弃、未冻结消费、无删除路径 | 不成立（不替代旧 canonical） | 不成立 | 不成立 | Registry §4；`replaces: []` |
| R14 | 无法复现复用收益（拿掉组件后能力仍可完整表达） | 不成立：拿掉后页面需重写媒体切换+标题/元信息/收藏装配（约 80 行）并重新耦合照片/模型边界 | 不成立：拿掉后页面需重拼推荐/失败/重试/默认外观分支 | 不成立：拿掉后设置会重新内联到详情页（与 095/099 决策冲突） | 提案 §1；099 §2.1；095 §2.4 |

**判定汇总**：R6 三项成立、R5（ModelEditSheet）成立、R7（ItemModelMedia/ModelEditSheet）成立、R8 三项成立、R12（三项程度不同）成立、R10 流程未闭环 → 当前实现不能通过。`merge` 的理由不是「以后会更好」，而是三项都有**可执行的最小迁移路径**且当前消费方已被 REG-11 冻结，可以保留实现止血（见 §3 各组件迁移路径）。

## 3. 逐组件复核（含补充反对理由 O-系列）

### 3.1 ItemIdentity

**现状事实**（证据目录 02 §1、§5；05 §1）
- 唯一真实消费方：`screens/ItemDetail.tsx:490`（`<ItemIdentity …modelMedia={<ItemModelMedia/>}/>`）；无组件级测试文件（`ItemIdentity.test.tsx` 不存在）。
- 视觉依赖双重：`:29` 导入 `components/screens/ItemDetail.module.css`（页面视觉 Module，直接触发 REG-12）；同时根节点与内部元素挂 `item-identity*`、`item-title*`、`item-qty`、`item-media*` 等**页面全局类**，这些类只定义在 `styles/item.css`（文件头 `owner：页面`，第 1 行；类定义第 47–136 行）。
- 组件职责：媒体槽（`ItemPhotoGallery` + `ItemMediaSwitch`）、标题/数量、状态 Badge、元信息（数量/分类/单位）、收藏按钮、标签 chips、长按指针事件。

**反对理由与逐条判定**

| # | 反对理由 | 判定 | 证据与说明 | 处置（最小） |
|---|---|---|---|---|
| O1 | 迁移计划只搬 5 个 Module 类，身份块**布局/节奏仍由页面全局 CSS 所有**；`styles/item.css` 的 14 个类（`.item-identity`、`.item-identity__media/__body/__meta/__meta-item/__meta-label/__tags`、`.item-title-row`、`.item-title`、`.item-qty`、`.item-media`、`.item-media__switch` 等）未列入迁移；因此目标态仍不满足 `visual: "domain"` 的「不得使用全局页面样式」定义（`component-admission.md:47`） | **成立** | `styles/item.css:1,47-136`；`ItemIdentity.tsx:92-155`；`ItemMediaSwitch.tsx:43-45`；提案 §7 只列 5 类 | 二选一并写入提案：①把这些类迁入 `features/item/components/*.module.css`（注意 `.item-media*` 属于已批准领域组合 `ItemMediaSwitch`，其登记 `visual: "none"` 需同步修正并重新走该组件的评审——**T4 范围需扩到 ItemMediaSwitch**）；②明确 ItemIdentity 是页面表面而非 domain 组合，撤回本提案并保持页面级、不登记。不能两者兼得 |
| O2 | **展示区含持久化写操作**：收藏按钮调用 `useFavoriteItemMutation`（版本递增的 PATCH），属 PAT-ZONE-01 展示区禁止的「写操作按钮」；提案 §1.1 以「状态切换不是页面动作」自证，但 Pattern 没有该例外 | **成立** | `ItemIdentity.tsx:135-146`；`mutations.ts:162-179`；`display-settings.md:21,30`；提案 §1.1 | Lead 二选一：把收藏移入管理区/操作区；或在 `docs/design/patterns/display-settings.md` 登记「收藏类轻量状态切换」显式例外（知识文档 + 验收清单同步），并在提案中引用 |
| O3 | **「管理照片」设置入口贴在主媒体槽上**：身份块组合 `ItemPhotoGallery`，后者在主图上渲染 `item-photo-manage` 浮钮；PAT-ZONE-01 §2.1.4 明确「设置入口只能在管理区……不得贴在主媒体槽上」，099 已登记为残余项。提案声称「主媒体是展示区：只显示当前媒体与只读状态」，与实际不符 | **成立** | `ItemPhotoGallery.tsx:252-253`；`ItemDetail.test.tsx:358-367`；`display-settings-099.md:137`（残余项 2）；`display-settings.md:30,70` | T4 必须一并处理（移到管理区或明确记录为 `ItemPhotoGallery` 既有债务 + 任务卡），否则不能声称展示/设置分离完成 |
| O4 | **canonical 封闭**：标签用裸 `<span className="chip">`，而 `Chip` 是标签唯一 canonical（`Chip.tsx` 明确「页面不再手拼 chip 类」，无 `onClick` 时提供纯展示态） | **成立（低严重度）** | `ItemIdentity.tsx:149-158`（第 153 行）；`Chip.tsx:1-13,56-70`；Registry 第 36 行 | 改用 `Chip`（无 `onClick` 的展示态），或给 `Chip` 增加受控 `as="span"` 展示 variant（canonical 变体，需在组件文档登记）；不得继续直写 `.chip` |
| O5 | **状态色映射重复/不可读**：`BADGE_TONE` 映射本身合理，但 `itemDisplayStatus` 的色调与生命周期文案分属两处（身份块徽标 + 状态卡），同一物品状态出现两套结论；数量在标题行 `×N` 与元信息「数量 ×N」重复渲染 | 不成立作为拒绝理由（徽标=结论、状态卡=生命周期事实有明确定义；数量重复是展示冗余） | `ItemIdentity.tsx:32-38,89,107-123`；099 §3.3 字阶表；`display-settings-099.md:4` | 记入迁移时的收敛项：删除重复数量呈现之一，避免首屏同一事实两次 |
| O6 | **props 泄漏视觉**：无 `className`/`style` 逃生口；`longPressHandlers` 是行为参数、`modelMedia` 是组合槽，均非视觉 | 不成立 | `ItemIdentityProps`：`ItemIdentity.tsx:46-72` | 保持；迁移时不得新增视觉逃生口 |
| O7 | **测试空白**：无组件级测试；页面测试只做 SSR 静态断言，未覆盖收藏 `aria-pressed`/禁用原因、分类后缀剥离、标签、长按绑定、照片↔3D 切换交互 | **成立** | `ItemDetail.test.tsx:121-175,230-241,304-312,358-367`（均 `renderToStaticMarkup`，第 89 行）；全仓测试对 `item-favorite-toggle`/`item-qty`/`item-identity-tags` 零命中（证据目录 05 §7） | 新增 `ItemIdentity.test.tsx`（jsdom + @testing-library，参照 `ItemPhotoGallery.test.tsx`）覆盖：默认媒体、切换、收藏禁用原因可读、徽标 tone、分类后缀、longPress 只在除主图外区域触发 |

**结论（ItemIdentity）**：当前实现 `merge`（维持 pending-merge）；提案的迁移设计**不完整**，O1/O2/O3 是门禁之外的硬缺口，O1 直接决定能否声明 `visual: "domain"`。最小迁移路径：①决定归属（feature Module 或保持页面表面）并把 `styles/item.css`/`ItemDetail.module.css` 的类清单写进提案；②PAT-ZONE 裁定（收藏、管理照片）；③`chip`→`Chip`；④补测试；⑤迁移后才可重评。影响文件：`ItemIdentity.tsx`、`ItemMediaSwitch.tsx`（若迁移 `.item-media*`）、`styles/item.css`、`components/screens/ItemDetail.module.css`、`ItemPhotoGallery.tsx`（管理照片入口）、`screens/ItemDetail.tsx`（若入口移位）、新增 Module/测试、Registry 数据与文档。

### 3.2 ItemModelMedia

**现状事实**（证据目录 02 §2、§4、§7、§8；05 §1、§5）
- 导出：`ItemModelMedia`、`ItemModelMediaView`、`ModelPreviewBoundary`。前两者仅被测试渲染（生产只消费 `ItemModelMedia`）；`ModelPreviewBoundary` 的生产消费方是 `ModelEditSheet.tsx:41,123`（错误边界），与媒体视图无关。
- 视觉依赖：`:28` `components/screens/ItemModel.module.css`（REG-12）；`:29` `../model-panel.css`（feature 文件但头部标注 owner=页面/层 pages）。槽内自建状态徽标（`.panelStatus`，`ItemModel.module.css:24-40`）与失败态（`.panelFailed`，第 71–74 行；`ItemModelMedia.tsx:88-95`）。
- 无内联视觉 style；媒体槽比例由父级 `ItemMediaSwitch`→`MediaStage` 提供，本组件只铺满（与 099 §2.1 一致）。

**反对理由与逐条判定**

| # | 反对理由 | 判定 | 证据与说明 | 处置（最小） |
|---|---|---|---|---|
| O1 | 反向依赖页面视觉模块 + 视觉归属标注混乱：`model-panel.css` 头部「owner：页面/层 pages」，若组件声明 `visual: "domain"`，必须把视觉与归属写清；提案未处理该文件的归属。补充门禁约束：`features/**` 下非 Module 的 `.css` 被归为 page 层（`css-properties.mjs:347-354`），在其中新增视觉/间距属性会产生新的 CSS-05/CSS-06 违规（不是冻结存量），因此**视觉类只能进 feature Module**，`model-panel.css` 只保留布局白名单属性 | **成立** | `ItemModelMedia.tsx:28-29`；`features/item/model-panel.css:1-10`；`component-admission.md:47`；`css-properties.mjs:315-356` | 把 5 个 Module 类搬入 `ItemModelMedia.module.css`（提案 §7 已列）；`model-panel.css` 只保留布局白名单属性并改注 owner=item feature（仅归属，不改取值）；确认没有把视觉/间距新写进 page 层文件 |
| O2 | 与 Badge/StatePanel 角色重复且迁移契约未定：状态徽标是 Badge 的角色；失败态是 StatePanel error 的角色。提案说「改用 Badge、失败态改用 StatePanel（或 Button+文案，按 StatePanel 的 kind 选择）」——**没有决定**：StatePanel 是 section 级结构（图标+标题+描述+主按钮，`StatePanel.tsx:86-141`），塞进 4:3 媒体槽需要 compact/浮标变体；若强行使用会改变 3D 槽内布局，若不用则继续自建第二套状态视觉 | **成立** | `ItemModelMedia.tsx:87-126`；`ItemModel.module.css:24-40,57-74`；`StatePanel.tsx:1-15,66-141`；Registry 第 41–42 行 | 明确：徽标用 `Badge`（外层由 feature Module 负责绝对定位）；失败态二选一并写入提案——(a) `StatePanel` 新增 `compact`/`inset` 受控变体（canonical 扩展，需登记变体与 a11y 契约）；(b) `Badge` + `Button` 重试（不改变槽位高度）。禁止两套并存 |
| O3 | **一个文件两个能力族**：`ModelPreviewBoundary` 是通用 3D 渲染错误边界，唯一生产消费方是编辑 Sheet，不是主媒体；作为 `ItemModelMedia` 文件的导出使「主媒体视图」记录里混入跨场景能力，且让 ModelEditSheet 反向依赖 pending 组件 | **成立** | `ItemModelMedia.tsx:31-50`；`ModelEditSheet.tsx:41,123`；Registry 第 106 行 | 拆出 `ModelPreviewBoundary.tsx`（feature 私有，仍需登记导出或并入某个已登记领域组合）；或在提案中说明保留理由并把 `ModelEditSheet` 的 composes 依赖登记 |
| O4 | **a11y 声明与实现不符**：提案 §8「role=status 由共享 Badge 语义承担」不成立（`Badge.tsx:43-53` 无 role/aria-live）；实际状态 span 也没有 role；「不会自动绑定」说明只存在于 Sheet 文案，主媒体只有徽标。失败态有 `role="alert"`，可保留 | **成立** | `ItemModelMedia.tsx:113-120`；`Badge.tsx:43-53`；提案 §8 表 | 若状态变化需要读屏播报，用带 `role="status"` 的 feature 私有包装（明确 aria-live 策略），或在提案中把「不播报」写成显式契约；修正 §8 不实描述 |
| O5 | 单消费证据表述误导：提案 §4 把 `ModelEditSheet.tsx` 列为第二消费方凑成 2 行，但它只用 `ModelPreviewBoundary`；媒体本身仍是单场景（domain 可接受，但登记 `consumers` 时必须按导出写清） | 不成立作为拒绝理由，但需修正表述 | 证据目录 05 §1；`ModelEditSheet.tsx:41,123` | Registry 登记时 `consumers` 仍为 2 个文件（真实引用），说明文字注明第二文件只消费边界 |
| O6 | 包装层可删除性：`ItemModelMedia` 只是 13 行 controller→view 适配；若把 controller 字段下放到页面会加重页面与控制器耦合，包装有收益 | 不成立 | `ItemModelMedia.tsx:132-145`；`use-item-model.ts:64-124` | 保留包装；测试缺口见 O7 |
| O7 | **测试缺口**：只测 `ItemModelMediaView`（SSR 静态）：未测 `ItemModelMedia` 的 `savedPreview===null` 分支、错误边界是否真的捕获异常、重试回调是否触发、`role="alert"` 以外 a11y；`onRetryPreview` 只被传入从未调用 | **成立** | `ItemModelMedia.test.tsx:8-14,20-34,45-97`；证据目录 05 §3、§5 | 补 jsdom 测试：抛错子节点→边界→父级展示失败态→点击重试回调；wrapper null；徽标/占位/推荐四态（现静态断言可保留） |

**结论（ItemModelMedia）**：`merge`；迁移方向正确（MediaStage 已被父级使用、无内联 style），但必须先定 O2（Badge/StatePanel 契约）与 O3（边界拆分），再按 §7 搬 5 类视觉并修正 `model-panel.css` 归属。影响文件：`ItemModelMedia.tsx`、新 `ItemModelMedia.module.css`、`components/screens/ItemModel.module.css`（移除本组件用类）、`features/item/model-panel.css`（归属注释/残留类）、`ModelEditSheet.tsx`（边界 import 调整）、`ItemModelMedia.test.tsx`、Registry。

### 3.3 ModelEditSheet

**现状事实**（证据目录 02 §3、§4；05 §4）
- 393 行：`ModelEditSheetBody`（视图/状态区/预览/推荐/动作/色板/滑杆/提示）+ `ModelEditSheet`（Sheet 外壳、视图切换、footer 保存条、控制器接线）。
- 视觉依赖：`:42` `components/screens/ItemModel.module.css`；`:43` `../model-panel.css`（页面归属标注）；`:233` 内联 `style={{ background: color }}`（色板圆点）。
- 非 canonical 控件：`:24` `import { Slider } from "../../../components/Overlays"`；canonical 是 `components/layout/SliderField`（Registry 第 59 行；Registry 迁移文本也写「SliderField 承担结构」，与提案 §7「滑杆行保持 Slider」矛盾）。
- 与主媒体重复实现：Sheet 内预览/状态/失败态（`ModelEditSheet.tsx:104-136`）与 `ItemModelMedia`（`ItemModelMedia.tsx:80-126`）几乎逐行同构，共用同一批 CSS 类。

**反对理由与逐条判定**

| # | 反对理由 | 判定 | 证据与说明 | 处置（最小） |
|---|---|---|---|---|
| O1 | 反向依赖页面视觉模块（现状）：`:42` 直接 import `components/screens/ItemModel.module.css`；提案 §7 计划搬 12 类，但必须先删该 import 才能满足 REG-12 | **成立（现状）** | `ModelEditSheet.tsx:42`；`component-admission.mjs:826-843` | 迁入 `ModelEditSheet.module.css`；删除 screens Module import |
| O2 | **内联视觉 style 会直接命中 REG-12**：`style={{ background: color }}` 被 `INLINE_VISUAL_STYLE_RE`（`component-admission.mjs:79`）匹配，规则在 `:845-847` 无条件拒绝；提案 §7 未处置，且**完全未分析 `ColorPicker`**（canonical 颜色选择器，已支持命名预设 + 内联色块由组件自身承担，`ColorPicker.tsx:1-60`）。这是「改用 canonical」的最自然路径 | **成立** | `ModelEditSheet.tsx:228-240`（233 行）；`component-admission.mjs:79,845-847`；`ColorPicker.tsx:38-48,85-184`；`ui-framework.baseline.json` 已冻结本文件 TSX-01:1 | 二选一并写入提案：(a) 用 `ColorPicker` + `presets={MODEL_OVERRIDE_COLORS}`（会引入「自定义颜色/无颜色」语义，需确认是否接受，或给 ColorPicker 增加 `presetOnly` 受控变体并登记）；(b) 另一种不写内联视觉的受控方案。无论如何必须消除内联 style |
| O3 | **canonical 滑杆矛盾 + 只读态缺陷**：使用非 canonical `Slider`（`components/Overlays.tsx:223-256`：无 `disabled`、无 PageUp/Home/End、无 `aria-valuetext`），而 canonical 是 `SliderField`（`SliderField.tsx:34-123`：有 disabled/键盘/`aria-valuetext`/读数）。提案 §7 说「保持 Slider」，Registry/审计口径说「SliderField 承担结构」，实施无法同时满足；现状只读/离线时滑杆仍可改草稿（`changeDraft` 无写权限守卫，`use-item-model.ts:340-343`），与提案 §8「disabled/readonly 控件禁用」不符，测试只断言了按钮/色板 disabled 未断言滑杆（`ModelEditSheet.test.tsx:131-145`） | **成立** | `ModelEditSheet.tsx:24,244-273`；`SliderField.tsx:12-123`；`Overlays.tsx:223-256`；`use-item-model.ts:222-226,340-343`；`ModelEditSheet.test.tsx:131-145`；Registry 第 59、107 行 | 改用 `SliderField`（若非接受其「读数在滑杆上方」布局，则给 canonical 增加 inline 行变体并登记变体契约）；只读态给滑杆传 `disabled`；补测试 |
| O4 | **结构与视觉未分层，迁移无法执行**：提案只说「区块改 SheetSection、字段组改 FieldGroup」，没有映射清单（哪些区块用 SheetSection、颜色/滑杆行用什么行原语、`FieldGroup` 的 h3 17/22 与 SheetSection h2 caption 字阶如何取舍）；`FieldGroup` 是为表单页设计的（`FieldGroup.tsx:1-22`），在 Sheet 内使用会引入页面表单节奏。393 行 + 新增结构有膨胀为超级文件的风险（AGENTS §2 阈值 800 行） | **成立** | `ModelEditSheet.tsx:223-293`；`SheetSection.tsx:1-22`；`FieldGroup.tsx:1-22`；提案 §7 第 4 条 | 在提案中给出**逐区块映射表**（推荐「推荐/绑定/回退」用 SheetSection，「外观」用 SheetSection + 行级受控组合；色板/滑杆用已批准控件，不自造行），并给行数预算 |
| O5 | **登记字段缺失 + composes 不可实现**：提案从未声明最终 `feature`/`composes`/`consumers`；按现状 imports 若原样登记 composes，会包含未登记能力名（`ItemPreview`、`ModelPickerPanel` 是存量快照组件，不在 `canonicalNames`；`ModelPreviewBoundary` 只有在 ItemModelMedia 先登记后才算），REG-12 unknown-compose 会命中（`component-admission.mjs:848-855`） | **成立** | 提案 §0–§11（无 composes 字段）；`component-admission.mjs:955-958`（canonicalNames 只含共享登记名 + DOMAIN_COMPOSITIONS 导出）；`ModelEditSheet.tsx:22-43` | 提案补登记值；`composes` 只列登记名（如 `Sheet`/`ActionBar`/`Button`/`SheetSection`/`FieldGroup`/`SliderField`/`ColorPicker`/`Badge`/`StatePanel`，按最终实现），其余内部依赖在文档说明；ItemModelMedia 必须先批准/同批登记，保证边界导出可被组合 |
| O6 | **测试与证据不实**：测试文件注释声称覆盖「保存、恢复原值」，实际只渲染 `ModelEditSheetBody`（不渲染 Sheet/footer）；保存/恢复按钮在 `ModelEditSheet.tsx:323-342` 从未被测试；Sheet 打开/关闭回设置视图（`:317-320`）、选择器视图切换（`:354-363`）无测试；只读态滑杆缺口见 O3 | **成立** | `ModelEditSheet.test.tsx:1-7,25,36-72`；`ModelEditSheet.tsx:317-320,323-342,354-363`；证据目录 05 §4 | 补测试（jsdom）：Sheet 打开态渲染 footer；dirty=false 保存禁用、dirty=true 可用、busy 态；关闭重开回设置视图；picker 切换与回退；只读态全部控件 disabled |
| O7 | **与主媒体的视觉/逻辑重复**：预览、状态徽标、失败态在 Sheet 与主媒体各写一份（同 CSS 类），同一领域状态的呈现出现两个实现，违反 canonical 单一来源；未来改一处会漏另一处 | **成立** | `ModelEditSheet.tsx:104-136` vs `ItemModelMedia.tsx:80-126`；`ItemModel.module.css:24-74` | T4 抽一个 feature 私有的「模型预览/状态」子组合（同一文件或私有组件，仍属 item feature），主媒体与 Sheet 共用；或至少收敛为同一组受控组件 + 同一可视契约 |
| O8 | 包装层可删除性：`ModelEditSheet` 承担 Sheet 外壳 + 视图切换 + footer 保存条 + 控制器接线，是真实装配层，非纯包装 | 不成立（保留） | `ModelEditSheet.tsx:298-393` | 保留；随 O4 拆分内部结构而非删除 |

**结论（ModelEditSheet）**：`merge`；当前实现与提案目标态都不可批准：O2 会直接让 REG-12 失败，O3 与 Registry/审计口径冲突，O5 使登记记录不可生成。这四项（O2/O3/O4/O5）+ O6 测试 + O7 去重必须写进提案与 T4 任务卡后才能实施。影响文件：`ModelEditSheet.tsx`、新 `ModelEditSheet.module.css`、`components/screens/ItemModel.module.css`、`features/item/model-panel.css`、`components/layout/SliderField.tsx`（若加变体）、`components/fields/ColorPicker.tsx`（若加 preset-only 变体）、`ItemModelMedia.tsx`（去重/边界拆分）、`ModelEditSheet.test.tsx`、Registry。

### 3.4 任务卡「特别检查」逐项核对

| 检查项 | 结论 | 证据 |
|---|---|---|
| 是否与 `MediaStage` 重复 | 否（ItemModelMedia 不自建比例槽，父级 ItemMediaSwitch 用 MediaStage） | `ItemMediaSwitch.tsx:39-58`；`ItemModelMedia.tsx:14-15,87-128`；`MediaStage.tsx:1-58` |
| 是否与 `CardSection` 重复 | 否（三项均不拥有卡片容器；模型摘要的 CardSection 在页面表面 `ItemDetailModelSection` 中） | `ItemIdentity`/`ItemModelMedia`/`ModelEditSheet` imports；`screens/ItemDetail.tsx:517,555,571` |
| 是否与 `SettingsRow` 重复 | ItemIdentity 元信息行与其角色**部分重叠**（label+值），但几何/语境（标题下一行的 inline 元信息 vs 设置行）不同，不判为重复；登记说明里应写明 | `ItemIdentity.tsx:114-147`；`SettingsRow.tsx`；Registry 第 33 行 |
| 是否与 `Sheet` 重复 | 否：ModelEditSheet 正确组合 Sheet（title/subtitle/detent/footer） | `ModelEditSheet.tsx:344-392`；`Sheet.tsx:26-52` |
| 是否与 `Segmented` 重复 | 否：ItemMediaSwitch 正确组合 Segmented | `ItemMediaSwitch.tsx:46-55` |
| 是否与 `Badge` 重复 | **是**：ItemModelMedia/ModelEditSheet 自建状态徽标与 Badge 同角色（颜色/字排/圆角），Badge 已覆盖 | `ItemModel.module.css:24-40`；`Badge.tsx:1-54`；Registry 第 42 行 |
| 是否与 `FieldGroup` 重复 | 否（三项均未实现字段组；迁移后应使用） | `FieldGroup.tsx:1-57` |
| 是否与 `SliderField` 重复 | **是（反向）**：ModelEditSheet 未用 canonical，改用非登记 `Slider` | `ModelEditSheet.tsx:24,244-273`；Registry 第 59 行 |
| 是否与 `ColorPicker` 重复 | **是**：ModelEditSheet 自建色板，未分析 `ColorPicker` | `ModelEditSheet.tsx:224-241`；`ColorPicker.tsx` |
| 是否与 `Chip` 重复 | **是**：ItemIdentity 裸写 `.chip` | `ItemIdentity.tsx:149-158`；`Chip.tsx` |
| 是否违反展示/设置/操作分离 | **是**：ItemIdentity 展示区含收藏写操作（O2）与贴媒体的管理照片入口（O3）；ModelEditSheet 内部设置/预览/操作分区总体正确（预览在 Sheet 内允许，footer 保存为操作区）；ItemModelMedia 的失败重试属瞬时恢复，可保留 | `display-settings.md:21,28-30,52,69-70`；`ItemMediaSwitch.tsx:7-13` |
| props 是否泄漏视觉 | 否：三项均无 `className`/`style` Props；但 ModelEditSheet 组件内部写内联视觉（O2），ItemIdentity 依赖页面全局类（O1） | 三个 Props 接口 |
| 是否页面级 DIY | ItemIdentity 最接近（身份块页面结构 + 页面全局类）；ItemModelMedia/ModelEditSheet 是领域装配，非页面 DIY；三项均未进共享目录 | `styles/item.css`；Registry §5 边界 |
| 测试是否覆盖关键不变量 | **否**：见各组件 O7/O6；三项都缺交互/失败路径/a11y 断言，ItemIdentity 无组件测试 | 证据目录 05 |
| 是否只是包装层可删除 | 否：三项均有真实装配/领域状态接线收益（R14 不成立）；但 `ItemModelMediaView`/`ModelEditSheetBody` 为测试专用导出，登记时须说明 | 证据目录 02 §7；05 §5 |
| 字号/间距/框架约束 | 现状：ItemIdentity 身份块字号来自页面 Module（`--type-page-title` 等）+ 页面全局间距；迁移后应由 feature Module/Stack/FieldGroup 承担；ModelEditSheet 的间距目前由 `model-panel.css`（页面归属）承担，需搬迁 | `ItemDetail.module.css`；`styles/item.css`；`model-panel.css` |
| 消费者是否超范围 | 否：真实消费方均在登记清单内（REG-11 当前无新增消费）；迁移不得新增清单外消费 | 证据目录 05 §1；`component-admission.mjs:786-804` |

## 4. 综合结论与 Lead 批准建议

### 4.1 为什么现在不能批准 Registry 变更（硬理由）

> 前置说明：本评审**不以**「存量 1643 条违规已冻结／`--baseline` 能通过」作为放行理由。冻结只豁免存量 CSS/TSX 违规计数；REG-06…13 是独立规则，组件状态/评审/字段/领域边界任何一条不满足都会直接失败（`component-admission-100.md` §2.2、§5 说明）。当前三项的问题恰好都落在不冻结的 REG 规则与展示/设置契约上。

1. **REG-12 直接失败**：三项仍 import `components/screens/**.module.css`；门禁要求 `visual: "domain"` 的 CSS 导入全部落在 `features/<feature>/`（`component-admission.mjs:832-843`）。状态改为 `domain-composition` 即触发 3 条 cross-feature-css。
2. **`ModelEditSheet` 内联视觉 style**：`style={{ background: color }}` 被 REG-12 专用正则命中（`:79,845-847`），与冻结基线无关；不修就不能声明 domain。
3. **登记字段不可生成**：`feature`/`composes`/`consumers` 未定；按现状 imports 填 `composes` 会命中 unknown-compose（`ItemPreview`/`ModelPickerPanel` 不在 `canonicalNames`），不填则 REG-07 missing-composes。
4. **裁决/状态不匹配**：本复审裁决为 `merge`（与 pending-merge 一致）；REG-08 要求 domain 必须是 `verdict=pass`（`component-admission.mjs:588-612`）。在实现未迁移前给出 pass 属于伪造证据，违反准入规范 §1.6/§7.2。
5. **流程未闭环**：作者自评不构成独立评审；Lead 尚未签署；提案只是迁移设计（§0 自述「本波只提交设计与自评，不实施视觉迁移」）。
6. **展示/设置分离与 CSS 归属仍有未决决策**（O1/O2/O3、`styles/item.css` 归属、`ItemMediaSwitch` 是否要扩范围重评）——这些不是文档措辞问题，会改变实现与登记内容。

### 4.2 Lead 批准建议

- **Registry 状态变更：不批准**。三项维持 `pending-merge`，冻结消费方不变（REG-11 继续生效）。
- **提案本身：需修改后再批为「T4 迁移设计输入」**（这不是组件准入通过，不改变 Registry 状态）。修改项见 §4.3。
- **本次复审：可签署为三项当前实现的独立评审结论（merge）**，用于替换/补充 Registry 的 `reviewRef`（如果 Lead 决定把 reviewRef 指向本文件），但不得据此把状态改成 domain。
- 复评通过（可签发 `verdict=pass`）的条件：T4 代码迁移完成 + 本文件 §4.3 全部关闭 + 一次新的独立评审（作者≠评审人；可继续由本人复审实际代码）+ Lead 批准 + 门禁证据（`--selftest`、`--baseline` 新增 0、REG-12 清零）+ 运行时验证（`.51` 预览四态）。

### 4.3 实施前置：必须修改/关闭的 8 项（M1–M8）

| # | 必须修改 | 关联反对理由 | 验收 |
|---|---|---|---|
| M1 | 决定 `ItemIdentity` 与 `ItemMediaSwitch` 的视觉归属：把页面全局类（`styles/item.css`）与 `ItemDetail.module.css` 的 5 类一并写进迁移清单；若迁 `.item-media*`，需同步修正 `ItemMediaSwitch` 的 `visual: "none"` 登记并重新评审该组件（T4 范围扩张需 Lead 明示） | O1/R6/R12 | 迁移后 `grep -ROn "components/screens/\|styles/item.css" features/item/components/{ItemIdentity,ItemMediaSwitch}.tsx` 无命中；`ItemIdentity` 目标态不再依赖全局页面类 |
| M2 | 展示/设置分离裁定：收藏按钮与「管理照片」入口（PAT-ZONE-01 §2.1/§2.1.4）；或登记 pattern 例外并同步知识文档与 099 残余项 | O2/O3 | 设计文档显式结论 + 测试断言；`.51` 预览主媒体无非展示动作 |
| M3 | `ItemModelMedia` 状态/失败态契约：Badge（定位由 feature Module 承担）+ `StatePanel` 或 `Badge+Button` 二选一，若扩展 StatePanel 变体则登记 canonical 变体 | O2/R7/R8 | 迁移后该文件无自建 `panelStatus/panelFailed` 类；变体契约文档化 |
| M4 | 拆分 `ModelPreviewBoundary`（或提案说明保留理由并按导出登记 composes 依赖） | O3 | 主媒体记录只含媒体能力；编辑 Sheet 的依赖路径清晰 |
| M5 | `ModelEditSheet` 去内联 style：改用 `ColorPicker`（或 preset-only 受控变体）并登记颜色语义（自定义/无颜色的取舍） | O2/R5 | `grep -n "style={{" ModelEditSheet.tsx` 无命中；REG-12 不再命中 |
| M6 | 滑杆收敛：改用 `SliderField`（或给 canonical 加 inline 行变体并登记）；只读/离线态所有控件 `disabled`；补 `aria-valuetext` 等 a11y | O3/R8 | 只读态测试断言滑杆 disabled；canonical 使用可检索 |
| M7 | 补登记字段与结构映射：`feature`/`composes`/`consumers` 最终值；Sheet 区块映射表（SheetSection/FieldGroup/行原语）；`ModelEditSheet` 与 `ItemModelMedia` 去重方案（共享预览/状态子组合） | O4/O5/O7 | 提案更新；REG-07/REG-12 预演通过（不运行门禁，按规则自检） |
| M8 | 测试补齐：ItemIdentity 组件测试；ItemModelMedia 边界/重试/wrapper/null 分支；ModelEditSheet Sheet 外壳/footer/保存禁用/只读/视图切换；全部使用 jsdom + @testing-library（同目录已有先例 `ItemPhotoGallery.test.tsx`） | O6/O7/各测试缺口 | 新增/更新测试文件；具体用例列入 T4 验收 |

### 4.4 建议的推进序列（Lead 决策）

1. Lead 裁定 M1/M2 的归属与 PAT-ZONE 例外（这是范围决策，不是实现细节）。
2. 按 M1–M8 修订提案 → 本人（或另一独立评审）对修订后的提案做一次设计复审（不产生 pass）。
3. 等待 `ui-final-audit` §6 的 T4 前置依赖（shape 波、state-sync）完成后，由实现 Agent 执行 T4 迁移（单独任务卡，明确写范围 = 3 组件 + 必要的 `ItemMediaSwitch`/`ItemPhotoGallery`/CSS 文件）。
4. 迁移完成：跑 `node scripts/ui-framework-check.mjs --selftest` 与 `--baseline`（新增 0；REG-12 无违规）、`ops test --profile fast --scope apps/web` 相关单测、`.51` 预览四态点验（照片/3D/推荐/失败 + 模型管理 Sheet）。
5. 本人（或另一独立评审）对**实际迁移后代码**出具 `verdict=pass` 复审 + Lead 签署 → Registry 数据改为 `domain-composition`（含 `feature`/`composes`/`consumers`/`visual: "domain"`），`--write-registry` 重生成文档，门禁复核。

### 4.5 影响文件（T4 预期，供拆任务卡）

- 必改：`apps/web/src/features/item/components/{ItemIdentity,ItemModelMedia,ModelEditSheet}.tsx`；新增 3 个 feature 私有 Module；`apps/web/src/screens/ItemDetail.tsx`（入口/组合微调）；`apps/web/src/components/screens/{ItemDetail,ItemModel}.module.css`（移除被 feature 消费的类）；`apps/web/src/styles/item.css`（身份/媒体布局类迁移或缩权）；`apps/web/src/features/item/model-panel.css`（归属/残留类）；`apps/web/src/features/item/components/ItemMediaSwitch.tsx`（若 M1 选择迁 `.item-media*`）；`apps/web/src/features/item/components/ItemPhotoGallery.tsx`（若 M2 选择迁移管理照片入口）。
- 测试：新增 `ItemIdentity.test.tsx`；更新 `ItemModelMedia.test.tsx`、`ModelEditSheet.test.tsx`、`screens/ItemDetail.test.tsx`；必要时 `tests/unit/item-media-layout.test.ts`。
- 文档/登记（仅 Lead 批准后）：`docs/progress/component-proposals/PROPOSAL-item-visual-ownership.md`（修订）、本评审文件（或后续新复审文件）、`scripts/ui-framework/component-admission-data.mjs`、`docs/design/component-registry.md`（生成）、`docs/progress/ui-cleanup-final.md`/新 T4 进度记录、若 PAT-ZONE 例外则 `docs/design/patterns/display-settings.md`。

## 5. 组件级裁决（机器可读）

<!-- admission-verdict: component=ItemIdentity; verdict=merge -->
<!-- admission-verdict: component=ItemModelMedia; verdict=merge -->
<!-- admission-verdict: component=ModelEditSheet; verdict=merge -->

裁决含义：三项当前实现未通过（R6/R8/R10/R12 等成立），按 `pending-merge` + 迁移路径处置；不是对提案目标态的 `pass`。目标态通过需按 §4.4 重新出具 `pass` 裁决。

## 6. 批准

- 结论：`merge`（三项）；Registry 状态维持 `pending-merge`。
- 批准：Lead（本文件机器头 `approvedBy=Lead` 为待签署角色；**未签署前不得变更 Registry**）；批准意见：
- 后续要求：§4.3 的 M1–M8 关闭 + §4.4 第 4/5 步的证据齐备后，可重新提交复评（评审人仍不得为实现者）。

## 7. 证据索引

`.artifacts/component-admission-review/`

| 文件 | 内容 |
|---|---|
| `README.md` | 约束声明、证据清单、只读复现命令 |
| `01-admission-rules.txt` | 准入规范/Registry/REG-07/08/12 源码/CSS 归属分类 |
| `02-implementation-evidence.txt` | 三组件 imports、内联 style、反向依赖、页面全局类、测试专用导出 |
| `03-canonical-comparison.txt` | Badge/StatePanel/SliderField/Slider/ColorPicker/MediaStage/SheetSection/FieldGroup/Chip/Sheet |
| `04-separation-and-css-ownership.txt` | PAT-ZONE-01、照片管理入口/收藏写操作、`styles/item.css`、CSS 所有权规则 |
| `05-consumers-and-tests.txt` | 消费方、测试渲染方式、测试专用导出、覆盖缺口 |
| `06-registry-and-gate-impact.txt` | PENDING_MERGES 现状、机器格式、静态门禁影响推演 |
