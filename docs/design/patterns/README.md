# Pattern Registry（交互模式登记）

本目录登记跨页面复用的交互模式（Pattern），回答「同类界面该按哪种结构/状态/交互组合」，向上承接[交互规格](../04-interaction-spec.md)与[系统流程与状态](../05-system-flows.md)，向下映射到共享组件与页面设计规格（`docs/design/pages/`）。

Pattern 不是组件清单：组件回答「这个控件长什么样」，Pattern 回答「这类任务应出现哪些表面、按什么顺序、何时消失、失败走向哪里」。页面实现必须引用 Pattern ID；有适用 Pattern 却自写一套的页面设计不进评审。

## 1. 登记表

| ID | 模式 | 权威规格 | 组件映射 | 已使用页面 | 状态 |
|---|---|---|---|---|---|
| PAT-NOTIFY-01 | 通知入口、未读 badge 与通知面板 | [notify-feedback.md](./notify-feedback.md) §2 | `NotificationBell`、`Sheet`、`ListRow` | 首页、提醒中心 | Preview |
| PAT-FEEDBACK-01 | 反馈通道取舍与生命周期 | [notify-feedback.md](./notify-feedback.md) §3 | `Toast`、`ToastProvider`、行内反馈、`Banner` | 全站 | Preview |
| PAT-TASK-01 | 后台任务进度、浮动胶囊与完成/失败落点 | [notify-feedback.md](./notify-feedback.md) §4 | `FloatingTaskPill`、任务卡 | 模型库（Run 面板）、首页壳层 | Preview |
| PAT-DISMISS-01 | 可关闭表面与消失方式 | [notify-feedback.md](./notify-feedback.md) §5 | `Toast`、`FloatingTaskPill`、`Banner` | 全站 | Preview |
| PAT-STATS-01 | 统计与摘要（区块内统计/身份卡摘要行） | [stats-summary.md](./stats-summary.md) | `StatBlock`、摘要行、`CardSection`/`SectionHeader` | 首页（宽屏总览）、空间页、家庭页 | Preview |
| PAT-SETTING-01 | 设置分组、父子依赖与数值参数行 | [settings-row.md](./settings-row.md) | `SettingsRow`（含 dependent 变体）、`NumberStepper`、`SliderField`、`Switch` | 家庭设置（提醒默认） | Preview |
| PAT-ZONE-01 | 展示 / 设置 / 操作三区分离：只读展示、管理 Sheet、浮动操作区 | [display-settings.md](./display-settings.md) | `MediaStage`、`CardSection`、`SettingsRow`、`Sheet`、`ActionDock` | 物品详情（首个完整样板）；收纳盒/柜子/家庭设置/模型库按同一原则抽查 | Preview |
| PAT-CODE-PRINT-01 | 单件标签：生成→校验→渠道→分享/导出→记录→贴好确认 | [code-labels.md](./code-labels.md) §1 | `LabelsSheet`、`LabelPaperPreview`、`PrintCheckList`、`PrintGuideSheet` | 物品详情、收纳盒详情、标签扫码结果、标签中心记录、批量页 | Draft（首个使用页：物品详情标签 Sheet） |
| PAT-CODE-SCAN-01 | 标签扫码：取景→本地识别→resolve→结果/异常/手输 | [code-labels.md](./code-labels.md) §2 | 共享取景/解码、`ScanResultView`、手输 Sheet | `/scan/code`（商品条码 `/scan` 只共享取景/权限/失败外壳，非本 Pattern 扩用页） | Draft（首个使用页：`/scan/code`） |

状态含义：

- **Draft**：只有规格或提案，尚无真实页面使用；不得作为实现依据直接铺开。
- **Preview**：至少一个真实页面按规格实现，状态矩阵与可访问性走查可复现；允许在其他页面扩用，扩用时必须补该页面的使用点与例外说明。
- **Stable**：≥2 个真实页面使用、Pattern 测试/截图矩阵稳定、偏离登记清零。
- **Deprecated**：被新 Pattern 取代，登记替代关系与迁移范围。

## 2. 准入与演进

新增 Pattern 必须同时满足：

1. **需求证据**：至少 2 个真实使用点（或 1 个使用点 + 明确的下一批扩用页面）；
2. **不重复**：检索本表与共享组件，说明与既有 Pattern/组件的差异；
3. **状态完备**：给出 loading/ready/empty/error/offline 等适用状态，以及零值、依赖、权限、长文本等 ready 内状态；
4. **可访问性**：语义、焦点、读屏、命中区、对比度、200% 缩放结论；
5. **验收证据**：可复现的页面/组件证据（测试或截图矩阵），并指定 owner。

生命周期与组件一致：Draft → Preview → Stable → Deprecated。Draft 的引用规则：

- Draft **只允许被其首个使用页**的 Page Spec 引用，且必须同时满足：① 规格文件完整（结构/状态/失败/可访问性/使用点/扩用计划）；② 该 Page Spec 的 Patterns 节标注「Draft（首个使用页；评审后转 Preview）」；③ 该页面实现后通过状态矩阵与可访问性走查即转 Preview；
- 转为 Preview 之前，其他页面不得扩用同一 Draft（在首个使用页转 Preview 后才允许扩用）；
- 未进入 Preview 且非首个使用页的 Pattern 不得被页面 Spec 引用为实现依据。

该规则解决「首个页面永远无法使用 Draft」的循环：首个使用页是该 Draft 的唯一合法引用者，也是把 Draft 推入 Preview 的责任页。

## 3. 复用与例外

- 页面设计规格（`docs/design/pages/*.md`）的「Patterns」一节必须列出使用的 Pattern ID；新增页面在评审时逐条对照。
- 同一交互在第二个页面出现时，必须选择：扩用既有 Pattern / 抽组件 / 登记例外，三选一，不允许「再写一套差不多的」。
- 偏离登记沿用[UI DIY 例外](../../architecture/implementation/ui-diy-exceptions.md)：写清替代方案评估、负责人与复查节点；例外不是新基线。
- 用户反馈或红队发现的模式级问题，先修订 Pattern（或新增 Pattern），再改页面；只修单页视为未闭环。

## 4. 与其他文档的边界

- 视觉取值、组件 API、token 与级联层：[设计系统实现契约](../../architecture/implementation/design-system.md)；
- 页面结构、路由与正常路径：[交互规格](../04-interaction-spec.md)；
- 失败路径、状态词汇与业务口径：[系统流程与状态](../05-system-flows.md)；
- 文案、单位与术语：[UI 文案与术语规范](../ui-vocabulary.md)；
- 具体页面的 IA/状态/验收：[页面设计规格](../pages/README.md)。
