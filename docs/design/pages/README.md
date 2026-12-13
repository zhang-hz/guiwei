# 页面设计规格索引

`docs/design/pages/` 存放逐页面的**页面设计规格（Page Design Spec）**：路由与入口、页面任务、信息架构（IA）、Pattern 引用、状态矩阵、内容清单、交互、响应式与验收。它是页面实现的权威依据；`docs/progress/` 中的页面设计与截图只作为历史证据，不作为规格。

## 已登记的页面

| 页面 | 路由 | 规格 | 已覆盖区块 |
|---|---|---|---|
| 首页 | `/` | [home.md](./home.md) | 通知入口/面板、待归位任务入口、任务胶囊、内容流 |
| 家庭 | `/family` | [family.md](./family.md) | 身份卡内「空间」摘要、成员卡头分组、三块 IA |
| 家庭设置 | `/family/settings` | [family-settings.md](./family-settings.md) | 五栏目、提醒默认父子依赖、保存/只读/冲突 |
| 模型库 | `/models` | [models.md](./models.md) | 系统/家庭同构目录、生产工作台、revision 预览、预览确认与发布、角色可见性、空态与反馈、模型简介与 AI 新建匹配 |
| 标签 Sheet | 非路由（物品/收纳盒详情、标签扫码结果） | [label-sheet.md](./label-sheet.md) | 纸面预览、模板切换、平台分享/导出、记录与贴好确认 |
| 标签中心 | `/labels` | [labels-center.md](./labels-center.md) | 摘要句、模板/记录两页签、重打与快照 |
| 标签模板编辑器 | `/labels/templates/:templateId` | [label-template-editor.md](./label-template-editor.md) | 三端断点、槽位式表单、介质与校准、预览与保存 |
| 批量打印 | `/labels/batch` | [label-batch.md](./label-batch.md) | 筛选/勾选/显式预检、多页 PDF、分批照片 |
| 标签扫码与结果 | `/scan/code`、`/s/:code` | [code-scan-result.md](./code-scan-result.md) | 取景/本地预检/手输/结果六态、公开壳（只覆盖标签码） |
| 商品条码扫码 | `/scan` | [scan-barcode.md](./scan-barcode.md) | 取景/手输/相册、解码即开「条码商品」对话框、单次逻辑查询与自动重试、确认交接 `/add`、失败与手动生成 |
| 添加物品 | `/add` | [add-item.md](./add-item.md) | 全阶段、条码交接、商品图末位、字段静默合并、AI 模型预选与成功绑定、编辑/离线/权限 |

> 「已覆盖区块」只说明该规格当前写到的范围；新增页面或页面大改时，先补规格再实现。
>
> 标签域 5 份规格覆盖 5 条路由（`/scan/code`、`/s/:code`、`/labels`、`/labels/templates/:templateId`、`/labels/batch`）。商品条码 `/scan` 与标签码 `/scan/code` 是两条独立流程，分别由 `scan-barcode.md` 与 `code-scan-result.md` 覆盖。

## 模板

每份规格按以下结构书写（可按页面裁剪，但不能缺少 IA、状态、验收）：

1. 路由与入口；2. 页面任务与成功标准；3. 信息架构（含数据口径与重复检查）；4. Patterns（ID + 落点 + 偏离）；5. 状态矩阵（页面级 + ready 内状态）；6. 内容清单（来源/单位/0 值语义）；7. 交互与焦点；8. 动效；9. 可访问性；10. 响应式；11. 验收（真实任务 + 截图矩阵）；12. 边界与扩展。

## 维护规则

- 页面 IA/视觉/交互变化必须在同一次提交内更新本规格；未更新规格的页面大改不进入评审。
- 规格只写当前有效设计，不写轮次、日期、版本与变更前后叙述；变更原因与证据写入 `docs/progress/`，由本目录引用结论即可。
- 规格必须引用 [Pattern Registry](../patterns/README.md) 的 ID；适用 Pattern 未使用且未登记例外时评审打回。
- 真实数据验收：截图矩阵需覆盖正常、零值/空、错误、离线、只读（适用时）、200% 缩放与真机尺寸；DEV 预览截图只作为开发证据，发布前以生产级测试环境 + 真实数据复核。
- 验收证据边界：截图对照与“零像素差异/视觉不变”只用于发现纯归类迁移的非预期附带变化，**不证明页面正确、缺陷修复完成或设计质量**；页面验收以设计审查、真实任务完成、真机状态矩阵与可访问性/尺寸/排版/交互检查为准（[UI 架构](../../architecture/implementation/ui-architecture.md) §8.2.1）。
