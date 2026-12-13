# 独立对抗评审：BarcodeProductSheet（条码商品对话框）

<!-- admission-review: proposal=docs/progress/component-proposals/PROPOSAL-barcode-product-sheet.md; author=web-scan; reviewer=design-review; approvedBy=Lead -->

- 日期：2026-12-13（Asia/Shanghai）
- 类型：组件准入独立评审（进度型文档）
- 评审对象：`features/catalog/components/BarcodeProductSheet.tsx`，以及 `PROPOSAL-barcode-product-sheet.md`
- 独立性声明：提案作者为 `web-scan`，本评审由 `design-review` 出具；评审人未参与被评审组件的编写，也未修改组件业务代码。评审依据为提案正文、组件源码、真实消费方扫描、注册表数据与 `ui-framework` 门禁输出。
- 批准：Lead（Registry 以 `approvedBy: "Lead"` 记录）
- 关联规范：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)、[商品条码扫码设计规格](../../design/pages/scan-barcode.md)

## 1. 评审前复核

| 项 | 结果 | 证据 |
|---|---|---|
| 提案字段完整（无空缺/占位符） | 通过 | 提案 §0–§10 均已填写；目标路径、状态、feature、`composes`、消费方、视觉归属齐全 |
| 与既有 canonical 的重叠分析可复现 | 通过 | 组件只 import `components/layout/Sheet`、`components/layout/ActionBar`、`lib/icons` 与同 feature `scan-visuals`；未 import 其它 canonical 的替代实现 |
| 消费方是真实源码文件（逐个打开确认引用） | 通过 | `screens/Scan.tsx` 第 37–41 行 import、第 411–421 行 JSX；`screens/AddItem.tsx` 第 41 行 import、第 733–743 行 JSX |
| 单消费视觉组件（REG-09 风险） | 否 | 本组件申请 `domain-composition`，不是视觉 canonical；两个真实消费文件，且 REG-09 只约束 `kind=shared` 的 canonical |
| 同角色命名/导出/目录冲突（REG-10 风险） | 否 | 共享 `Sheet` 仍是唯一面板原语；本组件是 `features/catalog` 内的领域组合，不在共享四目录，也不导出 `Sheet`；无同名文件 |
| 领域组合是否越界（REG-12 风险） | 否 | CSS 为同目录 `barcode-product-sheet.module.css`；`composes` 仅 `Sheet`/`ActionBar`（已登记）；消费方均为 `screens/`；无内联视觉 style |
| 迁移闭环（REG-13 风险） | 不适用 | 新建领域组合，`replaces` 为空，不替代任何旧 canonical |
| 作者/评审人独立性 | 通过 | 机器头 `author=web-scan`、`reviewer=design-review`，两者不同；`approvedBy=Lead` |
| 门禁自查 | 通过 | 登记前 `--baseline` 仅 1 条新增 `REG-06`（本组件未登记）；登记、评审与 `--write-registry` 后新增 0 条 |

### 1.1 对照准入规范 §7.1（Registry 字段）

| 字段 | 登记值 | 判定 |
|---|---|---|
| `status` | `domain-composition` | 合法：feature 私有装配层，非 canonical |
| `visual` | `domain` | 合法：视觉只落本 feature Module |
| `approvedBy` | `Lead` | 合法：唯一批准角色 |
| `reviewRef` | `docs/progress/component-proposals/REVIEW-barcode-product-sheet.md#barcodeproductsheet` | 合法：指向本评审的组件级裁决锚点 |
| `replaces` | 空 | 合法：不替代旧实现 |
| `consumers` | `screens/Scan.tsx`、`screens/AddItem.tsx` | 合法：两个真实 `screens/` 消费方 |
| `composes` | `Sheet`、`ActionBar` | 合法：均为已登记共享 canonical |
| `feature` | `catalog` | 合法：文件位于 `features/catalog/components/` |

### 1.2 对照准入规范 §7.2（评审文档机器格式）

| 要求 | 本文 | 判定 |
|---|---|---|
| 存在 `admission-review` 机器头 | 文档顶部，proposal 指向存在的提案 | 通过 |
| `author` 与 `reviewer` 不同 | `web-scan` ≠ `design-review` | 通过 |
| `approvedBy=Lead` | 机器头与 Registry 一致 | 通过 |
| `proposal` 指向存在的提案 | `PROPOSAL-barcode-product-sheet.md` | 通过 |
| 组件级 `admission-verdict` | `component=BarcodeProductSheet; verdict=pass`（§5.1） | 通过 |
| `domain-composition` 裁决为 `pass` | 是 | 通过 |

## 2. 拒绝理由候选（逐项判定）

| # | 拒绝理由候选 | 判定 | 证据 |
|---|---|---|---|
| R1 | 既有 canonical 已覆盖该角色，差异可用 variant 表达 | 不成立 | `Sheet` 只覆盖容器/焦点/标题/footer；`ActionBar` 只覆盖主/次操作；`StatePanel` 是全表面状态块，不能在同一表面持续展示条码卡与三列表格；注册表无商品资料表/条码对话框 canonical。组件的领域内容无法由这些 canonical 的 variant 组合表达 |
| R2 | 单消费视觉组件（真实消费 <2，且拥有视觉） | 不成立 | 本组件不是 canonical。真实消费文件为 `screens/Scan.tsx` 与 `screens/AddItem.tsx`（行号见 §3），满足领域组合 ≥1 消费方；它只拥有 feature 私有视觉，不触发 canonical 的双场景门槛 |
| R3 | 把页面 DIY 结构原样搬进共享目录换名，未消除重复 | 不成立 | 文件在 `features/catalog/components/`，不是共享目录；复用已登记 `Sheet`/`ActionBar`，没有第二套浮层/按钮；两个入口共用同一状态文案、表格与动作契约，消除的是同一业务流内的重复实现 |
| R4 | 只服务单个页面/单条业务流的领域视觉或页面语义进入共享 API | 不成立 | 正是因为它只服务 catalog 的条码商品流，才登记为 feature 私有领域组合；`BarcodeProductDialogState`/`CatalogProduct`/交接回调不进入共享 UI 库，也不进入共享组件 API |
| R5 | 领域组合自写视觉体系（新 token/颜色/字排/内联视觉 style） | 不成立 | 样式文件只使用既有语义 token（`--label*`、`--separator`、`--label-paper`、`--label-ink`、`--sp-3`、`--r-md`、`--type-*`）；无新增 token、无内联视觉 style；骨架的 `color-mix` 从既有 `--label` 派生。拥有的是本 feature 允许的商品条码内容视觉，不是第二套设计系统 |
| R6 | 反向依赖页面视觉模块、跨 feature 依赖或 screens 直接导入 | 不成立 | 组件 import 只有 `components/layout/Sheet`、`components/layout/ActionBar`、`lib/icons`、`../scan-visuals` 与同目录 CSS Module；`screens/` 是消费方而非依赖来源；无 `components/screens/**` 导入 |
| R7 | 与既有 canonical 职责重叠但 API 不可复用、且无删除/迁移计划 | 不成立 | 与 `Sheet`/`ActionBar` 是组合关系，不与它们竞争职责；无需 `replaces`；没有第二个 canonical 与它争同一角色 |
| R8 | 状态矩阵、无障碍、44pt 命中区、对比度、减少动效缺项 | 不成立 | 六态齐全（loading/hit/miss/unavailable/failure/offline）；`role="status"`/`role="alert"`、`aria-live`、`aria-atomic`、`aria-busy`、表格 `caption`/`th scope`、空值 `sr-only`「暂无」、条码 `role="img"` 名称含制式与完整数字；交互命中区由 `Sheet` 关闭钮 44pt 与 `ActionBar` 53pt/44pt 提供；对比度沿用 AA token；骨架在 `prefers-reduced-motion: reduce` 下取消动画 |
| R9 | 消费方证据不实（申报文件不引用组件，或测试/出口文件充数） | 不成立 | `Scan.tsx` 第 411–421 行实际渲染 `<BarcodeProductSheet … />`；`AddItem.tsx` 第 733–743 行实际渲染；`use-add-item-deep-link-handoff.ts` 只导入类型，未申报为消费方；测试文件未申报为消费方 |
| R10 | 作者自审、无独立评审、无 Lead 批准或无提案 | 不成立 | 机器头 `author=web-scan`、`reviewer=design-review`（不同）；`approvedBy=Lead`；提案文件存在且路径与机器头一致；本评审为独立文档 |
| R11 | 命名与角色同名词元/后缀/同名文件冲突，未声明 `replaces` | 不成立 | 共享 `Sheet` 是单词原语，本组件是 `BarcodeProductSheet` 领域名词组合，位于 feature 目录而非共享目录；没有同名文件；不声明 `replaces` 是因为没有替代旧实现 |
| R12 | 视觉/字号/间距归属越级（页面层写视觉、组件层写页面节奏、新增无法复用的 token） | 不成立 | 视觉只落本 feature Module；Sheet 外壳、footer、安全区、焦点与滚动由 `Sheet`；操作尺寸/命中区由 `ActionBar`；本 Module 只负责对话框内容节奏、条码卡、三列表格与状态文案；没有页面节奏或全局样式 |
| R13 | 替代旧实现但旧文件未废弃、未冻结新增消费、无删除路径 | 不成立 | `replaces: []`，不替代旧实现；没有旧文件需要废弃或删除 |
| R14 | 评审无法复现提案声称的复用收益（拿掉组件后能力仍可完整表达） | 不成立 | 拿掉组件后，`Scan.tsx` 与 `AddItem.tsx` 必须各自重写条码卡、三列表格、六态文案映射、空值读屏与主/次动作编排；`Sheet`+`ActionBar` 只能提供容器和动作，不能表达商品资料内容与状态语义。两个入口的文案/按钮终态也会分叉 |

判定结果：14 条拒绝理由候选均不成立。

## 3. 逐项复核证据

### 3.1 职责与重叠

- 职责：只把页面提供的条码、制式、六态查询状态渲染为 Sheet 内容，并回传确认/手动/关闭意图；不查询、不导航、不写草稿。
- 与 `Sheet`：`Sheet` 负责浮层行为与外壳；本组件只传 `title="条码商品"`、`detent="large"`、`footer`、`initialFocus=".sheet__title"`。
- 与 `ActionBar`：`ActionBar` 负责主按钮尺寸/加载态与次级文字动作；本组件只决定「确认生成物品 / 手动生成物品」文案与回调。
- 与 `StatePanel`：本对话框需要条码卡和表格持续可见，状态只是内联播报；`StatePanel` 会替换整个表面，形成不一致的状态布局，故不采用。
- 与 `BarcodeGraphic`：同 feature 的 SVG 绘制能力，负责图形几何与 `role="img"` 名称；本组件负责容器、数字分组、制式与表格。`BarcodeGraphic` 不是共享 canonical，按提案要求不写入 `composes`。
- 同角色检索：注册表无 `BarcodeProductSheet` 或商品资料表 canonical；`Sheet` 仍是唯一面板原语；本组件不构成第二个 Sheet canonical。

### 3.2 消费方真实性

- `screens/Scan.tsx`
  - 第 37–41 行：`import { BarcodeProductSheet, type BarcodeProductDialogState, type BarcodeProductMissLookup } from "../features/catalog/components/BarcodeProductSheet";`
  - 第 262–273 行：页面把查询结果归纳为 `BarcodeProductDialogState`（命中/未命中/不可用/失败/离线/加载）。
  - 第 411–421 行：`<BarcodeProductSheet open barcode={lookup.displayBarcode} format={lookup.format} state={dialogState} onClose={closeDialog} onConfirm={onConfirm} onManual={onManual} />`
  - 第 289–296 行：确认与手动分别进入 `/add`，命中携带商品、手动只保留条码。
- `screens/AddItem.tsx`
  - 第 41 行：直接 import 组件。
  - 第 192 行起：`useAddItemDeepLinkHandoff` 生成深链对话框状态。
  - 第 733–743 行：`{deepLink.dialog && <BarcodeProductSheet … />}` 渲染同一组件。
- 排除项：`screens/Scan.test.tsx`、`screens/AddItem.handoff.test.tsx` 是测试，不作为消费方；`features/item/use-add-item-deep-link-handoff.ts` 只 `import type` 状态类型，不渲染组件，也不作为消费方。

### 3.3 视觉归属

- `features/catalog/components/barcode-product-sheet.module.css` 由组件导入，位于 `components` 层，只消费既有 token。
- 无 `components/screens/**`、其它 feature CSS 或全局页面样式导入；无内联视觉 style；无 `className`/`style` 透传口。
- 条码图形黑/白与静区由 `BarcodeGraphic` 与本 Module 的 `barcodeCard` 承担；表格、骨架、状态文案与隐私脚注由本 Module 承担；Sheet 外壳与 ActionBar 不重复实现。
- 结论：`visual: domain` 成立，不是共享视觉体系。

### 3.4 状态与 a11y

- 六态与文案：loading「正在查询商品信息……」、hit「已找到商品信息」（仅读屏）、miss「没查到这个条码的商品，可以手动填写」、unavailable「商品目录暂时不可用，可以手动填写」、failure 使用页面提供的可读原因、offline「离线时不能查询商品，联网后可重新扫码」。
- 状态播报：非错误 `role="status"` + `aria-live="polite"`；failure/offline `role="alert"`；`aria-atomic="true"`。命中时状态 `<p>` 为 `sr-only`，避免视觉重复，但读屏仍可播报。
- 表格：原生 `<table>`、`<caption class="sr-only">商品资料</caption>`、三个 `<th scope="col">`；空值显示「—」且读屏「暂无」；`aria-busy` 只在 loading 置位。
- 条码：`BarcodeGraphic` 输出 `role="img"`，`aria-label` 包含制式与完整数字；数字同时以文本呈现，不依赖图形。
- 焦点/键盘：`Sheet` 负责焦点陷阱、Esc/遮罩关闭、打开时聚焦标题与关闭后焦点归还；Tab 可覆盖关闭钮、主按钮与「重新扫描」；Enter/Space 触发按钮。
- 命中区/对比度/动效：关闭钮 44pt、主操作 53pt、次级文字动作命中区 44pt；颜色只用语义 token；`prefers-reduced-motion: reduce` 取消骨架动画。
- 结论：无缺项，满足 R8 的反面条件。

### 3.5 迁移

- `replaces` 为空；没有旧实现被替代，也没有旧文件需要 `deprecated`/删除。
- 共享组件注册表中不新增 canonical，不扩张存量快照，不改基线。

## 4. 评审结论

**结论：`pass`，登记为 `domain-composition`。**

- 处置：在 `DOMAIN_COMPOSITIONS` 增加 `features/catalog/components/BarcodeProductSheet.tsx` 条目，`feature: "catalog"`、`visual: "domain"`、`approvedBy: Lead`、`composes: ["Sheet", "ActionBar"]`、`consumers: ["screens/Scan.tsx", "screens/AddItem.tsx"]`，`reviewRef` 指向本文 `#barcodeproductsheet`。
- 批准：Lead。批准意见：同意按 feature 私有领域组合登记；不得升级为共享 canonical，不得跨 feature 直接引用，不得修改业务代码或放宽门禁基线。
- 残余风险与后续要求：
  1. 若未来出现第二个 feature 的等价商品查询消费方，必须重新提案并评估升级 canonical；当前禁止跨 feature import。
  2. 新增导出视同新增组件，必须补充提案与独立评审。
  3. 若 `Sheet`/`ActionBar` 的契约变化导致本组件的焦点、动作或命中区行为变化，需复评本组件。
  4. 视觉只能留在 `features/catalog` 自有 Module；不得导入页面视觉模块或其它 feature CSS，不得新增未登记 token。
  5. 注册表重新生成后必须保持 `--baseline` 无新增 `REG-06`/`REG-07`/`REG-08`/`REG-12`；不得改 baseline 或存量快照绕过。

## 5. 组件级裁决（机器可读）

<a id="barcodeproductsheet"></a>

### 5.1 BarcodeProductSheet

<!-- admission-verdict: component=BarcodeProductSheet; verdict=pass -->

- 文件：`features/catalog/components/BarcodeProductSheet.tsx`
- 导出：`BarcodeProductSheet`
- 登记状态：`domain-composition`
- 视觉归属：`domain`
- 组合能力：`Sheet`、`ActionBar`
- 裁决理由：领域组合边界成立；只组合已登记能力；视觉在本 feature 内；两个真实页面消费方；六态与无障碍契约完整；不替代旧实现；独立评审与 Lead 批准齐全。

## 6. 评审禁止事项核对

- 评审人 `design-review` ≠ 提案人 `web-scan`，未参与被评审组件编写，未修改组件业务代码。
- 未用“以后会有更多消费方”补足证据；两个消费方均为当前真实源码。
- 未用截图替代状态矩阵与 a11y 证据；截图只能作为设计对照。
- 未先合入 Registry 再补评审；本评审与 Lead 批准先于 Registry 登记。
- 未把拒绝项加入存量快照，未修改门禁 baseline。
