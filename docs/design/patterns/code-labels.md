# 标签交互 Pattern 规格

> 本文件登记标签域两条 Pattern：`PAT-CODE-PRINT-01`（单件标签：预览/校验→预生成→系统分享/降级下载→记录→贴好确认）与
> `PAT-CODE-SCAN-01`（取景→本地识别→resolve→结果/异常/手输）。两条均以 Draft 登记，按 Registry
> 「首个使用页引用 Draft」规则被首个使用页的 Page Spec 引用；首个页面实现并通过状态矩阵/可访问性走查后转 Preview。

## 1. PAT-CODE-PRINT-01：标签生成与打印

### 1.1 适用与使用点

| 使用点 | 页面 | 说明 |
|---|---|---|
| 物品详情标签行 → 标签 Sheet | [label-sheet.md](../pages/label-sheet.md) | 首个使用页（转 Preview 的判定点） |
| 收纳盒详情标签行 → 标签 Sheet | [label-sheet.md](../pages/label-sheet.md) | 同源组件实例 |
| 标签扫码结果「打印标签」 | [code-scan-result.md](../pages/code-scan-result.md) | 同源组件实例 |
| 标签中心记录重打 | [labels-center.md](../pages/labels-center.md) | 复用标签 Sheet |
| 批量打印 | [label-batch.md](../pages/label-batch.md) | 多页 PDF/分批照片路径 |
| 模板编辑器预览 | [label-template-editor.md](../pages/label-template-editor.md) | 共用 preview 入口（0 写） |

### 1.2 结构（唯一主路径）

1. **生成**：`POST /label-templates/preview`（0 写）→ 纸面预览 + 校验清单；编辑器与 Sheet 共用同一 preview 调度（300ms 防抖、单在途、550ms 最小间隔、100 次/分、429 暂停）。
2. **校验**：阻断项聚合展示（服务端 422 `errors[]`），警告可继续；阻断时主操作保持不可用并解释（预生成失败给内联错误与重试）。
3. **预生成与分享**：打开 Sheet 且可写、在线、有活动码、模板可解析时，后台请求当前模板与位置模式的单件 PDF（`GET /label-renders/:codeId/pdf`，0 写），缓存字节、`renderKey`、`templateId` 与 `locationPrint`；准备完成前主按钮加载/禁用。就绪后单击「打印标签」，在同一用户手势链内同步构造 PDF `File` 并调用系统分享；模板或位置切换立即作废旧 PDF 并按新输入重新准备。
4. **降级与失败**：明确不支持分享文件（`navigator.share` 不存在或 `navigator.canShare` 拒绝 files）时，在同一手势内同步下载同一 PDF；分享取消（AbortError）不写记录不弹错；其它分享失败给可见错误与重试，不写记录也不降级为下载。
5. **记录**：`POST /label-prints`（唯一写入口）在分享成功后写 `shared + label_pdf`、降级下载后写 `exported + label_pdf`；失败明示「已分享，但记录失败」或「已生成，但记录失败」；`LABEL_RENDER_KEY_STALE` 作废旧 PDF 并给「重新生成」入口。
6. **贴好确认**：仅在有导出/分享记录时出现；确认写 `stuck`（服务端克隆最近记录快照）；文案「标签贴好了吗？[已贴好] [还没]」。

### 1.3 状态与失败

- 页面/Sheet 七态：loading（纸面骨架 + 主按钮准备态）、error（纸面内联 + 重试；PDF 准备失败可见错误与重试；分享失败可见错误可重试）、offline（不请求 preview 与 PDF、不伪造纸面、写禁用）、permission-denied（动作禁用 + 解释）、conflict（模板解析失败 → 系统模板 + 提示；`LABEL_RENDER_KEY_STALE` → 作废旧 PDF + 重新生成）。
- 时序与快照：主按钮在 PDF 准备完成前不可点击；单击时在用户手势内同步调用分享，调用前不 `await`；已准备 PDF 记录生成时的模板与位置模式，切换输入后旧字节与过期响应都不得被分享或写入记录。
- 记录语义：界面只出现「导出/分享/已贴好」，不出现「打印成功/打印过 N 次」。
- 批量差异：批量页保留预检为显式动作、照片路径每批 ≤9 张、每批一次手势与批量 PDF 路径；批量 PDF 用 batch renderKey；任一不可打印整体 422、不产出。单件 Sheet 只走 PDF 路径。

### 1.4 可访问性

二维码容器 `role="img"` + `aria-label="标签二维码，可用归位 App 扫描"`；状态 `aria-live="polite"`；错误 `role="alert"`；「打印标签」按钮在准备/分享/记录时 `aria-busy`；命中区 ≥44×44；对比度 ≥4.5:1；三主题纸面恒白、码恒黑；reduced-motion 静态替代。

## 2. PAT-CODE-SCAN-01：标签扫码找物

### 2.1 适用与使用点

- 首个/当前唯一使用点：`/scan/code`。
- 商品条码 `/scan` 是独立流程：只复用取景、相机权限与失败外壳，解码命中后打开「条码商品」对话框，不进入本地预检、`codes.resolve` 与标签结果页；对话框规格见 [scan-barcode.md](../pages/scan-barcode.md)。

### 2.2 结构

1. **取景**：BarcodeDetector 优先、zxing-wasm 回退，仅 `qr_code`；单帧在途、同文本 1.5s 去重、成功即停相机；离开释放轨道。
2. **本地预检（0 请求）**：trim + 可打印字符 → URL origin 严格等于部署 origin、pathname `/s/CODE`、无 query/hash/userinfo → CODE 正则 + 校验位；失败只提示「不是归位标签」，不发请求、不跳转、不打开外链、不记录原文。
3. **resolve**：`POST /codes/resolve`（服务端重新解析；扫码 120/分、手输 20/分）；结果 union：hit item / hit container / target_deleted / retired / unknown。
4. **结果页**：第一屏回答「是什么、在哪、怎么去」；位置路径完整；主操作底部；写动作只在 editor 显示；同样结果 UI 不复制第二套。
5. **手输兜底**：常驻「输入标签码」；六种失败态（权限拒绝/不支持/非 HTTPS/网络失败/本地预检拒绝/桌面无相机）都可达；结果与扫码同源。

### 2.3 状态与失败

- 九态：相机准备/取景中/识别中/权限拒绝/不支持/非 HTTPS/本地预检拒绝/网络失败/桌面无相机；全部保留手输出口。
- 离线：允许相机 + 本地预检；`codes.resolve` 唯一允许持久化的标签查询键 → 有缓存只读结果 + 横幅；无缓存「需要联网才能识别标签」；不做离线队列。
- 异常：`CODE_INCONSISTENT` → 提示刷新 + 问题编号，不猜修复；`CODE_NOT_FOUND` 统一「标签无效或不可用」，不泄露存在性。
- 公开壳 `/s/:code`：未登录不请求家庭数据；已登录有家庭 replace 到结果页。

### 2.4 可访问性

相机状态可读；手输输入字号 ≥16px；结果标题层级与动作命中区达标；键盘可完成手输与结果操作；对比度 ≥4.5:1。

## 3. 组件模式（Pattern 内复用组件）

| 组件 | 结构 | 真实使用点 |
|---|---|---|
| `LabelPaperPreview` | 纸面容器（比例 = 模板 dots）+ 图/骨架/错误三态；纸恒纯白、码恒纯黑、不叠加 App 装饰 | 标签 Sheet、批量缩略图、模板编辑器、记录快照、只读模板 |
| `CodeChip` | 17 字符等宽码 + 复制（44pt 命中）；复制反馈由调用方走 Toast | 标签行、标签 Sheet、标签扫码结果 |
| `PrintCheckList` | 阻断/警告聚合（422 `errors[]` + 200 `warnings[]`）+ 字段定位 | 标签 Sheet、模板编辑器、批量预检 |
| `ScanResultView` | 六类结果卡 + 主/次动作 + 位置路径 | `/scan/code`（扫码与手输同源） |

## 4. 偏离与例外

- 浏览器明确不能分享文件（`navigator.share` 不存在或 `navigator.canShare` 拒绝 files）：降级为下载同一 PDF 并写 `exported + label_pdf`，不算偏离；其它分享失败不降级，给可见错误与重试。
- 相机 UI 沿用既有扫码视觉例外域（HUD 材质/动效），不新增第二套取景样式。
- 模板预览 dataURL 只用于显示，不进入分享/导出路径（防止“预览当输出”）。
