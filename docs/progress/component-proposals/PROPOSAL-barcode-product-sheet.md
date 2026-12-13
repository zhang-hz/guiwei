# 组件准入提案：BarcodeProductSheet（条码商品对话框）

- 日期：2026-12-13（Asia/Shanghai）
- 类型：组件准入提案（进度型文档，允许日期）
- 提案人：web-scan
- 申请状态：`domain-composition`（不申请共享 canonical）
- 关联评审：`docs/progress/component-proposals/REVIEW-barcode-product-sheet.md`（独立评审，评审人 ≠ 提案人）
- 关联规范与设计：[组件准入规范](../../design/component-admission.md)、[共享组件注册表](../../design/component-registry.md)、[商品条码扫码设计规格](../../design/pages/scan-barcode.md)

## 0. 基本信息

| 项 | 内容 |
|---|---|
| 组件名（导出） | `BarcodeProductSheet` |
| 目标文件路径 | `features/catalog/components/BarcodeProductSheet.tsx` |
| 申请状态 | `domain-composition` |
| 所属 feature | `catalog` |
| 目标能力族 | 领域组合：一次条码商品查询的完整对话框表面（不是共享 Sheet/Dialog 原语，也不是表格原语） |
| 视觉归属 | `domain`（仅 `features/catalog/components/barcode-product-sheet.module.css`） |
| 组合的已登记能力 | `Sheet`、`ActionBar` |
| 真实消费方 | `screens/Scan.tsx`、`screens/AddItem.tsx` |
| 旧实现替代 | 不适用，`replaces` 为空 |

## 1. 能力缺口

商品条码扫码需要一个“一次查询、一次确认”的稳定对话框表面，同时表达解码值与查询结果：

1. 顶部按解码结果重绘条码图形、分组数字与制式，供人工核对；
2. 中部固定三列「名称 / 品牌 / 厂家」，空值统一「—」且读屏为「暂无」；
3. 承载六种查询状态（查询中 / 命中 / 未收录 / 目录不可用 / 查询失败 / 离线），状态文案与主按钮终态随状态唯一确定；
4. 命中时确认生成物品，其余状态手动生成物品；关闭或重新扫描结束本次逻辑查询。

共享 `Sheet` 只提供面板外壳（焦点陷阱、Esc、遮罩、滚动锁、标题、footer 槽），`ActionBar` 只提供唯一主操作与次级文字操作；共享组件库没有、也不应拥有“商品条码查询结果表面”这个能力。若不在 `features/catalog` 提供领域组合，两个入口（扫码页与 `/add?barcode=` 深链）都要各自重写条码卡、三列表格、六态文案映射和主/次动作编排，且文案与按钮终态容易分叉。

## 2. 为什么申请领域组合而不是共享 canonical

### 2.1 消费场景是同一业务流的两个入口，不是跨 feature 的独立场景

`BarcodeProductSheet` 的两个真实消费方是：

- `screens/Scan.tsx`：`/scan` 解码命中后打开；
- `screens/AddItem.tsx`：`/add?barcode=` 深链在进入页补一次查询。

两者是同一条“商品条码 → 查询 → 生成物品草稿”业务流的两个入口，不构成两个独立的能力场景，也没有第二个 feature 的消费方。按准入规范 §1.4 与 §4，单 feature 的装配层应登记为领域组合；把它做成 canonical 只会得到一个“只有本 feature 使用、却占据共享命名空间”的第二个 Sheet 包装层。

### 2.2 组件依赖已经登记的容器能力，剩余职责是业务装配

组件只组合 `Sheet`（面板容器）与 `ActionBar`（主/次操作），不重新实现遮罩、焦点陷阱、按钮、链接操作或底部安全区。把这些容器再包一层 canonical，不会消除任何重复，只会多一层无独立视觉/行为契约的转发；这正是规范 §1.3 所说的“把页面自拼结构搬进共享目录并改名”，不构成准入理由。

### 2.3 API 必须携带 catalog/查询业务语义，不适合放进共享 UI 库

组件的核心输入是：

- `BarcodeProductDialogState`：`loading | hit | miss | unavailable | failure | offline`，其中 `hit` 携带 `CatalogProduct`；
- `onConfirm(product)`：命中后把商品资料交给 `/add` 的交接；
- `onManual(lookup)`：未收录/目录不可用/失败/离线时保留条码但不带商品字段。

如果提升为 canonical，共享 UI 库就要接受 `CatalogProduct`、商品目录查询状态和 `/add` 交接口径；若为了通用化把这些都改成泛型/插槽，两个消费方仍需各自重写状态映射与文案，复用收益消失。共享组件不应知道页面路由、接口状态或商品目录字段（评审模板 R4）。

### 2.4 视觉是明确的领域数据形状，不是通用视觉体系

条码白底卡（黑条、白底、静区、等宽数字、制式）、固定三列商品资料表、查询中三行骨架与状态脚注，都是“商品条码查询结果”的专属内容形状；共享设计系统中没有对应的表格/条码 canonical，也不应为了本组件新建一套共享表格或条码视觉。该组件只消费既有 token，视觉落在本 feature 的 Module，符合 `visual: domain` 的领域视觉条件。

### 2.5 升级路径

若未来出现第二个 feature 的等价商品查询消费方，应先评估把“通用商品资料对话框”提升为 canonical（或把条码卡/商品资料表拆成受控共享原语）并按 §5 重新提案、独立评审、Lead 批准；在此之前，本组件不得跨 feature 直接 import。

## 3. 组件职责与边界

**一句话职责**：把页面归纳好的一次条码商品查询状态渲染成共享 Sheet 内的完整对话框，并把用户选择（确认命中商品 / 手动生成 / 关闭）回传给页面。

明确不负责：

1. 不发起、不重试、不缓存商品查询；查询预算与重试策略在页面与查询层；
2. 不持有 `open` 之外的对话框开关状态，不做路由跳转、不写草稿、不调用 `/add` 交接；
3. 不做相机取景、解码、手动输入校验、相册识别或权限处理；
4. 不展示商品图片、规格、价格、库存、位置建议、分类标签或结果卡；
5. 不重新实现 Sheet 外壳与 ActionBar 按钮样式，也不定义共享 token；
6. 不复用标签码 `/scan/code` 的结果表面或 Pattern。

## 4. 与既有组件的关系与重叠分析

| 既有能力 | 重叠点 | 差异点 | 结论 |
|---|---|---|---|
| `Sheet`（canonical） | 都提供面板容器、标题、遮罩、焦点陷阱、Esc、滚动锁 | 本组件只向 `Sheet` 传 `title`/`detent`/`footer`/`initialFocus`，不实现浮层行为；`BarcodeProductSheet` 是内容层 | 复用，不重复 |
| `ActionBar`（canonical） | 都提供主操作与次级文字操作 | 本组件只传命中/手动两种终态文案、忙碌态与回调；按钮尺寸、53pt 主操作与 44pt 文字动作命中区由 `ActionBar` 提供 | 复用，不重复 |
| `StatePanel`（canonical） | 都表达 loading/empty/error/offline 等状态 | `StatePanel` 是全表面状态块；本对话框需要在同一表面持续展示条码卡与三列表格，状态只是一行 `status`/`alert`，用 `StatePanel` 会替换内容并制造第二套状态布局 | 不复用，避免语义错位 |
| `BarcodeGraphic`（`features/catalog/scan-visuals.tsx`） | 都绘制条码 | 本组件只消费它绘制图形并把容器类交给本 feature Module；图形自身负责 SVG 几何与 `role="img"` 可访问名称，不是共享 canonical | 同 feature 复用，不写入 `composes` |
| `Icon`（`lib/icons`） | 都显示状态图标 | 本组件只在失败/离线状态用 `shield` 图标；图标库不是共享组件准入对象 | 直接使用，不写入 `composes` |
| `ScanPrivacyNote` / 扫码取景组件 | 同属 `/scan` 页面 | 取景、HUD、隐私提示是页面/表面层，本对话框只保留一句本地隐私脚注 | 不重叠 |
| `FamilyCatalogSheet`（同 feature） | 同为 catalog 的 Sheet | 家庭目录选择器的业务与内容不同，不共享 UI 或状态 | 不重叠 |

同角色检索：注册表中没有 `BarcodeProduct*`、`*ProductSheet` 或商品资料表 canonical；共享 `Sheet` 是单词名原语，本组件的导出名是领域名词组合，不是第二个 `Sheet` 实现，也没有同名文件或同目录文件冲突。`replaces` 为空，因为不存在被吸收的旧实现。

## 5. 消费方（真实场景）

| # | 消费文件（相对 `apps/web/src`） | 场景 | 引用证据 |
|---|---|---|---|
| 1 | `screens/Scan.tsx` | `/scan` 取景/相册/手输解码命中后打开；查询状态由页面 `dialogState` 归纳，确认/手动进入 `/add` | import `BarcodeProductSheet` 与两个状态类型（第 37–41 行）；`dialogState`（第 262–273 行）；JSX（第 411–421 行）；`onConfirm`/`onManual`（第 289–296 行） |
| 2 | `screens/AddItem.tsx` | `/add?barcode=` 深链没有扫码页交接结果时，在进入页打开同一对话框补一次查询；确认/手动/关闭后写入草稿或仅保留条码 | import（第 41 行）；`useAddItemDeepLinkHandoff`（第 192 行起）；JSX（第 733–743 行） |

- 所属 feature：`catalog`；两个消费方均为 `screens/` 页面，符合领域组合“同 feature 文件或页面”的消费边界。
- 不计入消费方：`screens/Scan.test.tsx`、`screens/AddItem.handoff.test.tsx` 等测试文件；`features/item/use-add-item-deep-link-handoff.ts` 只导入状态类型，不渲染组件，也不作为消费方登记。
- 两个入口共用同一 UI 契约：命中时表格有值、主按钮「确认生成物品」；其余状态表格空值、主按钮「手动生成物品」；查询中主按钮忙碌禁用；关闭/重新扫描结束本次查询。

## 6. 状态与无障碍

| 状态 | 视觉 | 行为 | 可访问性 |
|---|---|---|---|
| loading | 条码卡立即显示；表格三行骨架；主按钮 busy 禁用 | 主按钮显示「正在查询商品信息」；不提供再次查询 | 状态文案 `role="status"` + `aria-live="polite"`；表格 `aria-busy` |
| hit | 三列表格显示名称/品牌/厂家；空单元格「—」 | 主按钮「确认生成物品」，回调携带 `CatalogProduct` | 命中状态文案对读屏保留为 `sr-only`「已找到商品信息」；表格 `caption` 与列头语义完整 |
| miss | 三列空值「—」 | 主按钮「手动生成物品」，回调 `lookup: "miss"` | 状态文案 `role="status"`；空值读屏「暂无」 |
| unavailable | 三列空值「—」 | 主按钮「手动生成物品」，回调 `lookup: "unavailable"` | 状态文案 `role="status"` |
| failure | 状态文案带 `shield` 图标；不铺红色背景 | 主按钮「手动生成物品」；不展示状态码、端点、第三方名称或原始错误 | `role="alert"`；`aria-atomic`；文案由页面提供可读原因 |
| offline | 状态文案带 `shield` 图标 | 主按钮「手动生成物品」；不发起查询 | `role="alert"`；与页面离线状态一致 |
| 空值单元格 | 「—」，不补造字段 | 不改变表格三列结构 | `sr-only` 文本「暂无」 |
| 关闭中 | `open=false` 时由 `Sheet` 播退出场 | 父级卸载/关闭；焦点归还触发控件 | `Sheet` 的 `use-modal-overlay` 统一处理焦点归还 |

- 键盘：`Sheet` 提供焦点陷阱、Esc/遮罩关闭与打开时焦点进入标题（`initialFocus=".sheet__title"`）；Tab 顺序覆盖关闭钮、主按钮与「重新扫描」；Enter/Space 触发按钮；无方向键交互。关闭后焦点归还由共享浮层底座负责。
- 读屏：`Sheet` 输出 `role="dialog"`、`aria-modal` 与标题关联；条码图形由 `BarcodeGraphic` 输出 `role="img"`，名称包含制式与完整数字（如「EAN-13 条码，6901234567892」）；数字同时以文本呈现；表格使用原生 `table`/`caption`/`th scope="col"`；状态文案 `role` 与 `aria-live` 按状态选择。
- 命中区：`Sheet` 关闭钮 44pt；`ActionBar` 主操作 53pt、次级文字操作命中区 44pt；表格与条码卡不是交互控件，不要求 44pt。
- 对比度：只消费既有语义 token（`--label`/`--label-2`/`--label-3`/`--label-paper`/`--label-ink`/`--separator` 等），不新增颜色或字号档位，对比度沿用设计系统 AA 档；失败与空值不使用红色底。
- 动效：骨架做轻微明暗过渡；`prefers-reduced-motion: reduce` 下取消骨架动画；Sheet 进出场由共享 `MotionConfig` 降级，组件不写第二套分支。

## 7. API 契约

- `open: boolean`：是否打开；`false` 时由 `Sheet` 播退出场，父级负责卸载/关闭。
- `barcode: string`：展示数字；UPC-A 12 位、UPC-E 8 位，其余为规范化位数。
- `format: BarcodeFormat`：本地解码/校验得到的制式，用于图形、数字分组与「EAN-13 / EAN-8 / UPC-A / UPC-E」标签。
- `state: BarcodeProductDialogState`：六种查询状态；`hit` 时携带 `CatalogProduct`，`failure` 时携带页面提供的可读 `message`。
- `onClose: () => void`：关闭并回到取景；Esc、遮罩、关闭钮与「重新扫描」共用。
- `onConfirm: (product: CatalogProduct) => void`：命中后确认生成物品。
- `onManual: (lookup: "miss" | "unavailable") => void`：未命中/不可用/失败/离线时手动生成物品；保留条码，不携带商品字段。
- 受控/非受控：完全受控；组件不持有查询状态、不发起请求、不写路由。
- 失败方式：无异常抛出、无静默吞错；失败由 `state: failure` + 可读 `message` 表达，组件不展示内部错误原文。
- 组合约束：只能在路由/页面层使用，必须由调用方提供 `open` 与六态 `state`；组件内部固定组合 `Sheet` + `ActionBar`，不接收 `className`/`style` 逃生口。
- 副作用与并发：无数据写入副作用；回调只在点击时触发一次；查询预算、重试与“一次打开只查询一次”的并发约束由消费页面/查询层持有。

## 8. 视觉归属与样式

- 视觉归属：`domain`（feature 私有视觉），不是共享视觉 canonical。
- 样式文件：`features/catalog/components/barcode-product-sheet.module.css`，声明在 `components` 层；只被本组件导入。
- 责任划分：Sheet 外壳/遮罩/滚动/标题/footer 由共享 `Sheet`；主/次操作尺寸与命中区由共享 `ActionBar`；本 Module 只负责内容纵向节奏、条码白底卡、三列表格、骨架、状态文案与隐私脚注。
- token：`--sp-3`、`--label-paper`、`--label-ink`、`--separator`、`--r-md`、`--font-mono`、`--type-caption`、`--type-table-cell`、`--type-table-header`、`--label`、`--label-2`、`--label-3`；均为既有 token，无新增 token、无硬编码主题色。骨架的 `color-mix(in oklab, var(--label) 12%, transparent)` 只从既有 `--label` 派生。
- 不导入 `components/screens/**`、其它 feature 的 CSS 或全局页面样式；没有内联视觉 `style`；没有 `className`/`style` 透传口。
- 响应式：内容最大宽 560px；三列固定比例（40/28/32），窄屏只换行不横向滚动；条码图形按容器宽度等比缩放并保留白边静区。

## 9. 测试与验收

- 组件级证据：`screens/Scan.test.tsx` 覆盖打开/查询/命中/空值/失败/关闭等对话框行为；`screens/AddItem.handoff.test.tsx` 覆盖 `/add?barcode=` 深链场景。测试文件不是消费方，只作为行为证据。
- 设计证据：[商品条码扫码设计规格](../../design/pages/scan-barcode.md) §5–§11 给出状态矩阵、文案、焦点、a11y 与 390/834/1440/200% 验收口径。
- 可执行验收（不运行 `ops test`）：
  - `node scripts/ui-framework-check.mjs --selftest`：规则夹具必须全部通过；
  - `node scripts/ui-framework-check.mjs --baseline`：不得新增 `REG-06`/`REG-07`/`REG-08`/`REG-12`；
  - `node scripts/ui-framework-check.mjs --write-registry` 后注册表指纹与文档一致（`REG-05`）。
- 预期门禁影响：登记后 `BarcodeProductSheet` 从“未登记新增组件”变为已批准的领域组合；`visual: domain` 的 CSS 只落 `features/catalog/`，`composes` 只列已登记的 `Sheet`/`ActionBar`，消费方只列两个 `screens/` 页面，不触发 REG-12；不登记为 canonical，不触发 REG-09/REG-10；`replaces` 为空，不触发 REG-13。
- 不新增共享组件、不改业务代码、不把测试/出口文件写成消费方、不扩张存量快照。

## 10. 作者自检清单

- [x] 已检索注册表与代码，确认没有可复用的等价 canonical 或可扩展 variant
- [x] 申请 `domain-composition`，不是 canonical；没有第二个 feature 消费方
- [x] 消费方是两个真实 `screens/` 页面，排除测试、出口文件与只导入类型的 hook
- [x] 只组合已登记的 `Sheet`/`ActionBar`；`BarcodeGraphic`/`Icon` 不写入 `composes`
- [x] 视觉只落本 feature Module，使用既有 token，没有跨 feature 或页面视觉依赖
- [x] 状态矩阵、键盘、读屏、44pt 命中区、对比度、减少动效已给出
- [x] 不替代旧实现，`replaces` 为空；不扩张存量快照
- [x] 评审人另行指定，作者不参与自审
