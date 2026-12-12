# 标签 Sheet（单件标签）设计规格

## 1. 路由与入口

- 不是独立路由：由物品详情（`/items/:itemId`，E2）、收纳盒详情（`CabinetScreen` 收纳盒 Sheet，E3）与扫码结果（`/scan/code`）的「标签」行/结果卡打开，为 `Sheet large`（宽屏 Dialog）。
- 组件：`features/labels/components/LabelsSheet.tsx`；上下文为 `{ entityType, entityId, entityName, locationShort }`，三个使用点共享同一实例。
- 边界：不承担模板编辑（`/labels/templates/:templateId`）、不承担批量（`/labels/batch`）、不提供屏幕码/1:1 屏幕校准。

## 2. 页面任务与成功标准

- **一个字任务**：把当前实体的标签生成出来并按平台分享/导出，随后可选地确认「已贴好」。
- **成功标准**：纸面预览与模板一致；分享/导出成功才写记录；取消分享不写记录、不报错；失败有持久可见通道（纸面内联错误 + 重试），不只在 Toast。
- **非目标**：不承诺直连打印机；不宣称系统验证「打印成功」；不做打印队列/后台任务。

## 3. 信息架构（IA）

| 区域 | 内容 | 数据口径 |
|---|---|---|
| 标题 | 实体名 · 模板来源 · 尺寸（mm 由 `spec.size` 派生，1 位小数） | 实体行 + 模板列表默认解析 |
| 状态句 | 无码/未打印/已导出/已贴好/已停用 + 内容有更新叠加 | `GET /codes` 实体行 |
| 纸面预览 | `POST /label-templates/preview`（0 写）；比例严格等于模板 | preview `widthDots/heightDots` |
| 警告条 | 截断/字号/隐私/内容更新/介质提示 | preview `warnings[]` |
| 模板选择 | 系统/家庭模板可切换（仅对这张标签生效）；显示「当前使用：手动选择/家庭默认/系统默认」 | `GET /label-templates` |
| 主/次操作 | 平台矩阵见 §7 | 角色 / 在线 / 导出记录 |
| 更多 | 模板管理、打印记录、转移标签、停用并换新码 | 路由 + `POST /codes/:id/transfer`、`/retire`、`POST /codes` |
| 指引行 | 「在汉码 App 里打印」打开 `PrintGuideSheet`（动态尺寸） | `spec.media.print` |
| 记录写入 | 导出/分享/贴好三类动作 | `POST /label-prints`（唯一写入口） |

**重复检查**：批量、模板编辑、记录列表各只有 `更多` 一处入口；「已贴好」只在已导出后出现一次；桌面不再保留重复的「导出 PDF」。

## 4. Patterns

| Pattern | 落点 | 说明 |
|---|---|---|
| PAT-CODE-PRINT-01（Draft；首个使用页：物品详情） | 生成 → 校验 → 渠道 → 分享/导出 → 记录 → 贴好确认 | 同源 Sheet 在物品详情/收纳盒详情/扫码结果三处实例化 |
| PAT-FEEDBACK-01 | 成功 Toast（2.6–3.6s）、失败内联持久通道 | 分享取消不弹错误；同一事件只走一个通道 |
| PAT-DISMISS-01 | Sheet 关闭、警告条 | 不保留常驻成功段落 |
| PAT-STATS-01 | 状态句与时间摘要 | 不出现统计卡/「打印过 N 次」 |
| PAT-SETTING-01 | 模板选择行 | 单选胶囊，保持 44pt 命中区 |

> PAT-CODE-PRINT-01 按 Registry「首个使用页引用 Draft」规则登记；页面实现并通过状态矩阵/a11y 走查后转 Preview。

## 5. 状态矩阵

| 状态 | 呈现 |
|---|---|
| loading | 纸面骨架 + 状态句骨架；模板选择占位 |
| empty | 不适用（必有实体或结果）；无码走 noCode 分支 |
| error | 纸面内联错误 + 重试；记录失败提示「已生成，但记录失败」并可重试 |
| offline-readonly | **不请求预览、不显示纸面**；显示码、状态句与「离线不能预览，联网后可打印/导出」；分享/PDF/补打禁用 |
| permission-denied | 入口不打开（viewer 只读行）；本组件仍显示「打印和分享需要编辑权限」 |
| conflict | 模板解析失败 → 系统模板 + 提示；码不可打印 → 内联「已停用」+ 换新码；`LABEL_RENDER_KEY_STALE` → 「标签内容已更新，请重新生成」 |

ready 内状态：`noCode`（生成编码）/`retired`（换新码）/`unprinted`（生成分享）/`exported`（出现「已贴好」）/`stuck`（状态句带相对时间）；`contentUpdated` 叠加提示补打。

## 6. 内容清单

| 内容 | 来源 | 规则 |
|---|---|---|
| 状态句 | 实体行 `printState/printSummary` | 无开发术语；时间用家庭时区相对时间 |
| 模板来源 | 默认解析链 | 手动选择/家庭默认/系统默认 |
| 尺寸 | `spec.size` dots → mm | 1 位小数；与介质档案 `print.*` 分开表达 |
| 警告 | `warnings[]` | 去重后逐条展示；不阻断 |
| 错误 | 稳定错误码 → 文案映射 | 不解析 `detail`；`requestId` 显示为「问题编号」 |

## 7. 交互与焦点

- 平台动作矩阵：iOS/iPadOS（所有宽度）主「分享标签图片」（两步手势：准备 → 再点分享），次「导出 PDF / 保存 PNG」；桌面主「下载打印 PDF」，次「下载 PNG」。
- 分享成功写 `shared + png_2x`；分享取消 0 记录；`NotAllowedError` 给可见降级（重试/保存图片/PDF）。
- 下载 PDF/PNG 字节返回并完成保存后写 `exported`；写失败明示「已生成，但记录失败」。
- 「已贴好」仅在存在导出/分享记录时出现；确认文案「标签贴好了吗？[已贴好] [还没]」。
- 叠层规则：Sheet 上再开 Sheet 前先关当前层，不堆叠。
- 焦点：打开聚焦标题区；确认层默认焦点在「还没」；操作按钮 `aria-busy`。

## 8. 动效

纸面出现 220ms 淡入 + 4px 位移；二维码不做入场动画；Sheet 280ms ease-out；reduced-motion 近零时长、无抖动。

## 9. 可访问性

- 二维码容器 `role="img"` + `aria-label="标签二维码，可用归位 App 扫描"`；
- 状态变化 `aria-live="polite"`，错误 `role="alert"`；
- 命中区 ≥44×44；对比度 ≥4.5:1；手机输入字号 ≥16px；
- 三主题下纸面恒白、码恒黑。

## 10. 响应式

Sheet `large`；宽屏为 Dialog（由共享确认/浮层底座选择）；纸面宽度自适应并保持模板比例；200% 缩放无横向滚动、主操作可达。

## 11. 验收

- 渲染/预览/批量 0 记录；分享成功 1 条 `shared`、取消 0 条；PDF 下载 1 条 `exported`；确认贴好 1 条 `stuck`；
- 分享失败降级可达；`stuck` 未导出时提示「先导出或分享一次」；
- 离线打开不请求 preview、不显示骨架错误弹层；
- 入口去重：物品详情、收纳盒详情、扫码结果三处同源组件实例。
