# 第三方扫描 App 与照片→3D 重建：外部能力研究

本文回答外部有哪些 iOS 扫描 App、它们能导出什么格式、照片→3D 有哪些重建路径，以及这些路径在 PWA 中的链路上限；它位于外部能力研究层，不定义当前模型导入方案。相邻文档：[3D 与 PWA 平台能力](./3d-and-pwa.md)、[渲染性能](./rendering-performance.md)、[模型系统](../architecture/backend/model-system.md)。

> **当前模型链边界**：模型内容只有受限 Clay TSX → Clay Scene IR v2，由 `@guiwei/clay-render` 生成五视图；**不接收 GLB/USDZ/OBJ/扫描参考，不调用摄影测量或图生 3D 网格 API，不引入外部网格资产**。本文的 App 矩阵、格式对比、重建服务、CC0 资产与导入 UX 均为外部背景资料；当前不采用这些输入。

## 0. 外部能力要点

1. **扫描只在原生侧闭环**：iOS 17 起 Object Capture 可“拍摄 + 设备端重建 → USDZ”，完整链路要求 LiDAR 机型（iPhone 12 Pro 及后续 Pro、iPad Pro 2020+）。PWA 拿不到 LiDAR/深度，也不能本地重建；WebXR 在 iOS Safari 不可用。因此第三方扫描 App 的产物只能经“文件 App → 浏览器上传”进入 Web。
2. **第三方导出以 GLB/USDZ/OBJ 为主**；不同 App 的贴图、面数、单位与坐标系差异很大，外部方案需要服务端归一化，不能直接消费原文件。
3. **照片→3D 有两条外部路线**：商业 AI 图生 3D API（分钟级、成本低、拓扑不稳定）与自建摄影测量（COLMAP/OpenMVS 等，几何更真实但工程与算力成本高、低纹理物品失败率高）。
4. **外部资产可以来自 CC0 模型库或参数化生成**，但与当前 Clay IR 的内容身份、15 类基础形状、五视图与质量门不是同一套体系。
5. **PWA 链路的真实风险是上传与失败恢复**：扫描原始文件常为 20–200 MB，iOS PWA 的后台上传与断点续传能力有限，iCloud 未下载文件、切后台中断与格式不识别都会提高失败率。

## 1. iOS 3D 扫描 App 导出矩阵

> 以下为公开资料整理的外部能力，价格、导出菜单与可用性可能变化；不是当前支持的导入格式。

| App / 开发商 | 价格与导出收费 | LiDAR 要求 | 扫描方式 | 导出格式（重点） | 典型文件大小 | 存「文件」App→网页上传 | 隐私/条款要点 | 公开可用性 | 外部定位 |
|---|---|---|---|---|---|---|---|---|---|
| **3D Scanner App**（Laan Labs / AI Photo Editor Lab SRL） | 免费下载；部分高级功能订阅；基础 LiDAR/TrueDepth 扫描与多格式导出可用【已验证：App Store 描述含订阅说明】 | LiDAR 模式需 LiDAR 机型；Photo Mode 用 Apple Object Capture（无需 LiDAR，但出模更慢） | LiDAR 实时 / TrueDepth / Object Capture Photo Mode | GLB、GLTF、OBJ、STL、DAE；USDZ（AR QuickLook 分享）；点云 PLY/PTS/PCD/XYZ/LAS；DXF | 网格 5–60 MB；点云 50–300 MB【推测】 | 支持分享到文件/导出 | 本地处理为主；订阅制；需看隐私政策（未逐条核） | 活跃 | 外部方案中少见的“Object Capture + 直接 GLB”通道 |
| **KIRI Engine**（KIRI） | Basic 免费：无限扫描/无限导出/无水印/可商用；Pro 订阅【已验证 KIRI 官方】 | LiDAR 扫描需 iPhone 12 Pro+ / iPad Pro 2020+；Photo Scan（摄影测量）任意 iPhone 可用 | 摄影测量 / LiDAR / NSR 无纹理 / 3DGS（后两者 Pro） | Photo Scan：OBJ、FBX、STL、GLB、GLTF、USDZ、PLY、XYZ；LiDAR：仅 OBJ、USDZ；3DGS：PLY（可转网格） | 网格 10–100 MB（可调减面）；含贴图【推测】 | 导出到文件 App | 云端处理（照片会上传服务器）；免费版有照片上限；商用允许 | 活跃 | 格式最全的外部备选之一 |
| **Scaniverse**（Niantic Spatial） | 免费：不限量设备端 Gaussian Splat；云处理/多人协作付费；网格导出走云【已验证 App Store 描述】 | 不强制（LiDAR 用于网格质量） | 设备端 3DGS 为主；云端出 mesh | SPZ、PLY、GLB、FBX（mesh 通常需云处理） | Splat 20–200 MB；mesh 10–80 MB【推测】 | 可导出/share | Niantic Spatial 条款；扫描进入其“全球地图”生态需注意【默认上传行为公开资料未说明】 | 活跃 | 偏 splat 视觉，不是网格导入的首选 |
| **RealityScan**（Epic Games） | 免费（需 Epic 账号） | 不强制（摄影测量） | 摄影测量（照片上传云处理） | iOS：仅 OBJ；Android：GLB；可选发 Sketchfab【已验证官方文档】 | OBJ 30–150 MB（含材质/贴图）【推测】 | 下载到设备 | 照片上传 Epic 云；Sketchfab 可选；Epic 条款 | 活跃 | OBJ 需外部服务转 GLB |
| **Polycam**（Polycam Inc.） | 免费下载 + Pro 订阅；导出是否免费/受限以 App 内菜单为准，公开资料未给结论 | 不强制（其 3D 扫描支持无 LiDAR） | 摄影测量 / LiDAR / 3DGS（构造/建筑向） | App Store 近期描述：OBJ、DAE、FBX、STL、DXF、PLY、ESX；GLB/USDZ 未列 | 20–200 MB【推测】 | 导出/网页端下载 | 云平台；Pro 订阅；数据条款偏企业 | 活跃 | 格式偏 CAD，免费导出限制不明 |
| **Luma 3D Capture**（Luma AI） | 免费 | 不需要（iPhone 11+） | NeRF/3DGS 云处理 | 历史支持 mesh/NeRF/GS 导出 | — | 支持 | — | Genie 已停服，仅可导出旧内容【已验证：App Store 更新说明】 | 外部方案中应排除 |
| **Record3D**（Marek Simonik） | 免费 3 个视频；导出扩展包付费 | 需 LiDAR 或 TrueDepth | LiDAR RGBD 视频 | FBX、glTF、OBJ、PLY 序列、Alembic；RGBD mp4 | 大（逐帧视频） | 支持 | 本地、无追踪/无广告（官方声明） | 活跃 | 仅适合开发者/特殊用途，不适合物品扫描 |
| **AI 图生 3D** | 见 §3 | 不需要 | 1–4 张照片 → 模型 | GLB/USDZ/OBJ（API 直接给 GLB） | 1–10 MB | 服务端 API 调用，无需用户传大文件 | 数据出境需评估 | 见 §3 | 外部“随手拍”路径，不是当前模型链 |

> 说明：“能否保存到文件 App 再上传”= iOS 分享面板的“存储到文件”+ 浏览器 `<input type="file">` 读取 Files；这是第三方 App 与 PWA 之间唯一稳定通道（PWA 无法接收系统分享菜单）。【已验证机制 / 具体 App 行为需真机确认】

### 1.1 外部路径对照

| 路径 | 用户步骤 | 单模型成本 | 预期成功率 | 适用 |
|---|---|---|---|---|
| AI 图生 3D（照片 1–4 张） | PWA 内拍照/选图 → 上传 → 轮询 → 预览保存 | 约 $0.10–0.30 API | 中高（轮廓准，细节弱） | 外部方案中链路最短 |
| 3D Scanner App（Object Capture Photo Mode） | 扫 → 导出 GLB → 文件 App → PWA 上传 | 免费/订阅 | 高（硬质有纹理物品） | 高价值物品、需真实比例 |
| KIRI Engine Photo Scan | 扫（任意 iPhone）→ 导出 GLB → 文件 → PWA | 免费（Basic） | 高 | 无 Object Capture 条件时 |
| CC0 资产或参数化低模 | 选择或生成后用外部管线导出 | 0 | 100% | 演示与常见物品默认值 |

## 2. 外部格式：USDZ / GLB / OBJ

> 当前 Clay 模型不使用这些格式；本节只说明外部导入方案的格式特性。

| 维度 | **GLB（外部主格式）** | USDZ | OBJ |
|---|---|---|---|
| 坐标系/单位 | Y-up、米、右手系（glTF 2.0 规范） | Y-up、米（USD 默认 1 unit = 1 m） | 通常 Y-up，但单位/朝向不统一（依导出器） |
| 材质 | PBR metallic-roughness + `KHR_materials_*`；支持 `COLOR_0` 顶点色 | USD Preview Surface；顶点色需 `primvars:displayColor`（工具支持参差） | .mtl + 外部贴图；顶点色属扩展，兼容性参差 |
| 贴图 | 内嵌或外链；可转 KTX2 | 打包进 zip（零压缩，常极大） | 贴图/材质分离，常为 zip 包 |
| 拓扑 | 三角面；常见高模 | 三角/四边（Apple Object Capture Mac 端可 quad） | 三角/多边形 |
| 二次编辑友好度 | ★★★★★（gltf-transform/Blender 全链路成熟） | ★★★（USD 生态强，但 Web 工具少） | ★★★（万能但松散） |
| 体积 | 最小（可 meshopt/KTX2） | 大（zip 未压缩几何，需 usdcrush） | 中（取决于贴图） |
| 坑 | 不同 App 的 GLB 可能带 4–16K 贴图/百万面；需减面 | 有时是 USDZ 变体/带动画；iOS 端 GLB 支持差（Web 端才用） | 单位/朝向随机；MTL 路径丢失；zip 结构不规范 |

外部方案的共通结论：GLB 是 Web 原生加载、顶点色与归一化都较顺的格式；USDZ 适合 iOS AR 预览，需外部工具转 GLB；OBJ 可读但需要修坐标与材质。这个结论不改变当前模型链“只有 IR v2”的边界。

### 2.1 外部归一化流程（背景）

```text
输入（GLB/USDZ/OBJ/ZIP，可能 20–200 MB）
 → 解包/解析（zip：取 .glb/.gltf/.obj/.usdz；usd-core/Blender USD 导入 USDZ）
 → 合并图元、应用变换、居中、统一到 Y-up / 米制
 → 丢弃材质与贴图；新建哑光材质
 → 拓扑处理：weld/去重、重算法线、decimate 到目标面数
 → 顶点 AO：BVH + 半球采样，写入 COLOR_0
 → 记录 bbox 真实尺寸（extras.dimensions）
 → gltf-transform：join/simplify/meshopt（无贴图时不需要 KTX2），导出 GLB
 → 预览缩略图（Blender headless 离屏渲染 / three.js 截图）
```

外部实现要点：

- 顶点 AO 可用 Python + `mathutils.bvhtree` 生成：对每个顶点沿法线半球发射 16–32 条射线，命中率即遮蔽；结果确定、可批量，存为 `COLOR_0`。
- 减面优先保轮廓：collapse 到目标面数后检查最小厚度（避免衣物/细管消失）；必要时做多档 LOD。
- 不保留原贴图：贴图是体积与风格一致的敌人；原始文件可归档到冷存储，线上只发归一化 GLB。
- 坐标系：GLB 天然 Y-up/米；USDZ/OBJ 导入后统一做“最长边归一”并在 `extras` 记录原始尺寸，避免不同 App 尺度混乱。
- 外部验收指标：单物品面数、文件体积、缓存/首载耗时与 draw call；这些是外部 GLB 管线的指标，不是当前 Clay IR 的验收口径。

## 3. 照片 → 3D：外部重建路径

### 3.1 AI 图生 3D API

| 服务 | 输入要求 | 输出格式 | 价格量级（检索时） | 商用条款 | 备注 |
|---|---|---|---|---|---|
| **Tripo（VAST）** | 1 张图（图生 3D）/ 2–4 张多视图 | GLB/USDZ/OBJ/FBX 等（格式转换接口） | 无贴图图生约 $0.20/次；标准贴图约 $0.30；附加项另计【已验证官方定价】 | 商业可用（按其条款，以官方为准） | 外部方案中可直接拿无贴图网格 |
| **Meshy** | 1–4 张图 / 文本 | GLB/FBX/OBJ/USDZ | Mesh only 20 credits；带 2K 贴图 30 credits；remesh/UV/convert 另计【已验证官方定价】 | 商业可用（按其条款，以官方为准） | 备选；credit→USD 换算依套餐 |
| **Rodin / Hyper3D（via Krea API）** | 图 / 多视图 / 文本 | GLB/FBX/USDZ/OBJ | 按其 API 文档 | 以官方条款为准 | 质量口碑好，适合高质量档 |
| **腾讯混元 3D（Hunyuan3D）** | 图 / 文本 | GLB/OBJ（开源权重可自建） | 云 API 按量；开源版可自托管 | 开源许可证（社区许可，商用条款以官方为准） | 有 GPU 时可自建 |
| **国内其他 API** | 图 / 文本 | GLB/OBJ | 各家按量 | 以官方条款为准 | 数据合规优先选境内 |

> 价格单位：Tripo 1 credit = $0.01；Meshy 用 credit 制。价格与条款以官网为准。

### 3.2 自建摄影测量

| 方案 | 作用 | 优点 | 代价/风险 | 许可 |
|---|---|---|---|---|
| **COLMAP**（SfM + MVS） | 照片 → 相机位姿 → 稠密点云 → 网格 | 工业标准、可脚本化、社区资料多 | 配置繁琐；低纹理物品成功率低；CPU 慢，GPU 需编译/驱动 | BSD 系，较友好（具体版本以官方为准） |
| **OpenMVS / OpenMVG** | 稠密重建 / MVS 补位 | 与 COLMAP 互补 | 参数敏感、维护活跃度一般 | 需逐一核对（OpenMVS 社区版许可需确认） |
| **Meshroom / AliceVision** | 图形化摄影测量流水线 | 开箱即用、节点式 | 桌面 GUI 为主；AGPL-3.0，SaaS/分发前需确认 | AGPL |
| **3D Gaussian Splatting**（nerfstudio/gsplat + COLMAP poses） | 照片 → 3DGS | 视觉真实感强、训练比 NeRF 快 | 产出是 splat 非网格；Web 查看需专用渲染器；与可调颜色/大小的网格体系不兼容 | 多为 Apache-2.0（nerfstudio）/ 以官方条款为准 |
| **Instant Meshes / Blender** | 重拓扑、减面、UV、烘焙 | 免费、headless 可自动化 | 需要写 Blender 脚本；质量依赖参数 | GPL/Blender 许可 |
| **托管摄影测量 API**（Polycam / Luma 等） | 免自建 | 快速验证 | 单价高、数据出境、锁定 | 商业 |

外部方案的成本量级：

| 项目 | 假设 | 单次成本 | 说明 |
|---|---|---|---|
| 服务端摄影测量（COLMAP dense） | 100–200 张 12MP，GPU 实例 | 约 $0.05–0.30 / 次 | 云 GPU $0.3–1.2/小时，单次 5–20 分钟；CPU 方案更便宜但 30–90 分钟 |
| 3DGS 训练 | 同上 + 10–30 分钟训练 | 约 $0.15–0.60 / 次 | 需先跑 COLMAP 位姿 |
| AI 图生 3D | 1 个物品 | 约 $0.05–0.50 / 模型 | 具体价格查各厂商官网 |
| 存储 | meshopt+KTX2 后约 0.3–2 MB/模型 | 1 万模型约 3–20 GB | 量级可忽略 |
| 带宽/CDN | 单次查看 1–3 MB | 视 CDN 方案 | — |

外部结论：服务端重建的硬成本不是瓶颈，质量与工程复杂度才是；家庭物品场景通常把“AI 低模”作为默认、把“扫描”留给高价值硬质物品。这是外部方案判断，不是当前模型链的输入。

## 4. 外部资产来源

### 4.1 CC0/免费资产

| 来源 | 许可 | 内容 | 适配度 |
|---|---|---|---|
| **Kenney**（kenney.nl） | CC0 | 游戏资产包（家具、食物、生活用品、容器） | 低模、风格统一，适合 clay 化参考 |
| **Quaternius**（quaternius.com） | CC0 | 低模家具/家居/自然资产 | 参考 |
| **Poly Haven**（polyhaven.com） | CC0 | 模型 + HDRI + 材质 | 环境/柜体参考 |
| **ambientCG**（ambientcg.com） | CC0 | 材质/HDRI | 仅参考（当前模型不用贴图） |
| **Sketchfab CC0 过滤** | 各资产 CC0 | 海量物品 | 需逐个核许可与拓扑 |
| **Khronos glTF Sample Models** | 多种（含 CC0/CC-BY） | 测试用标准模型 | 仅测试 |

> 使用规范：入库时记录 `source / license / author / URL`；CC-BY 需保留署名；禁止抓取来源不明资产。

### 4.2 参数化生成（外部参考）

| 类别 | 生成方式 | 可行性 | 示例参数 |
|---|---|---|---|
| 收纳盒/箱/抽屉 | RoundedBox + 内壁/盖子 | ★★★★★ | 长宽高、圆角、开合状态 |
| 书/文件堆 | 多个 Box 随机旋转/厚度 | ★★★★★ | 数量、厚度、倾斜 |
| 瓶/罐/杯/锅 | LatheGeometry（旋转轮廓）+ Torus 把手 | ★★★★★ | 高/半径/口宽/把手 |
| 鞋/包 | 基础形体 + 圆角/挤压 | ★★★ | 轮廓曲线、尺寸 |
| 衣物（折叠/卷） | 变形圆柱/Box + 噪声 | ★★★ | 折叠数、蓬松度 |
| 玩具/玩偶 | 球体/胶囊/圆角块组合 | ★★★ | 头身比、颜色 |
| 织物/软袋 | 低模 + 噪声 | ★★ | 仅近似轮廓 |
| 异形/复杂物品 | 扫描或 AI 生成 | — | — |

外部资产路线的常见组合是“参数化模板 + AI 图生 3D + 少量扫描”；当前模型链采用另一条路线：AI 直接创作受限 Clay TSX，经编译器生成 IR v2，不经过外部网格资产。

## 5. 外部导入 UX（背景）

> 以下描述的是“如果提供第三方扫描导入”时需要处理的 UX，不是当前产品入口。当前模型生成页只接受照片与文本输入，不接受 GLB/扫描文件。

### 5.1 三条外部导入路径

```text
① 照片 → AI 建模（PWA 内闭环）
   [拍 1–4 张/选图] → 客户端压缩到长边 1024–2048 → 上传（<5 MB）→ 服务端 AI 任务
   → 轮询（30–90s，展示进度/取消）→ 3D 预览（可调颜色/尺寸）→ 保存到物品

② 第三方 App 扫描 → 导入（高价值物品）
   [App 扫描] → 导出 GLB/USDZ → 存储到「文件」→ PWA「导入模型」
   → <input type="file" accept=".glb,.gltf,.usdz,.obj,.fbx,.zip"> → 选择文件
   → 上传（分片/可断点）→ 服务端归一化（10–60s）→ 预览 → 保存

③ 外部资产库选择（兜底）
   [搜索/分类] → 选模板 → 调颜色/尺寸 → 保存
```

### 5.2 外部 UX 规则

| 场景 | 设计 |
|---|---|
| 格式提示 | 明确“支持 GLB（外部主格式）/ USDZ / OBJ / ZIP”，并给出导出指引 |
| 文件大小 | 上传前读取 `File.size`：超过上限拒绝并提示导出低模/GLB；大文件提示 Wi-Fi |
| 进度 | 分片上传显示百分比 + 预计时间；归一化阶段显示“正在简化模型…”（SSE/轮询） |
| 失败原因 | 文件过大/中断；格式不识别；扫描质量差（孔洞/漂浮面）；内容不是单体；0 字节导出 |
| 权限/iCloud | Files 中的 iCloud 文件可能需先下载；读取 `File` 失败时提示“下载到本机后重试”【需真机验证】 |
| 兜底 | 归一化失败时保留原文件，允许重新调整（换 LOD/裁剪），而不是让用户重扫 |
| 隐私 | 扫描原文件仅用于生成；AI 路径需告知照片将上传至第三方 AI 服务并获同意 |

### 5.3 外部链路的体积/耗时预期（4G ≈ 1.5 MB/s 有效带宽）

| 输入 | 大小 | 上传 | 服务端处理 | 总耗时 |
|---|---|---|---|---|
| 照片 ×4（AI 图生） | 1–5 MB | 1–4 s | 30–90 s | 0.5–1.5 分钟 |
| 扫描 GLB（高模带贴图） | 30–80 MB | 20–55 s | 15–45 s | 1–2 分钟 |
| 扫描 OBJ+贴图（zip） | 100–200 MB | 70–140 s | 30–90 s | 2–4 分钟 |

## 6. 外部方案的风险与验证边界

| 问题 | 影响 | 验证方式 |
|---|---|---|
| iOS standalone PWA 从“文件”App 选择 100 MB+ GLB（含 iCloud 未下载文件）并上传是否稳定 | 外部导入体验 | 真机验证 |
| 各家 App 导出菜单/免费策略变动（Polycam 是否仍出 GLB/USDZ；免费导出是否受限） | 兼容性 | 定期核对 App Store 描述与实测 |
| 第三方 App 导出的 GLB 是否带 `COLOR_0`、单位是否米制、是否 Y-up | 归一化脚本健壮性 | 抽样 5–10 个样本 |
| AI 图生 3D 的商用条款与数据出境 | 合规 | 核对具体条款文本 |
| 顶点 AO 在“薄片/细管”物品上的观感（是否过黑） | 视觉质量 | 10 个样本 A/B |
| iOS PWA 上传 100 MB+ 时的内存/中断行为（切后台） | 失败率 | 真机验证 |

这些验证只服务于外部扫描/导入方案；当前 Clay 模型链的验证由 `ops test --profile render` 与模型质量门承担。

## 7. 链接清单

### 扫描 App / 官方商店

- 3D Scanner App（App Store 描述含导出格式与 Photo Mode）：https://apps.apple.com/us/app/3d-scanner-app/id1419913995
- KIRI Engine 导出格式（Photo Scan 支持 GLB/GLTF/USDZ/OBJ 等；LiDAR 仅 OBJ/USDZ）：https://www.kiriengine.app/zh/features/export-formats
- KIRI Engine Basic vs Pro（免费无导出墙、价格、LiDAR 机型、商用）：https://www.kiriengine.app/blog/kiri-engine-basic-vs-pro
- Scaniverse（App Store 描述：SPZ/PLY/GLB/FBX、免费设备端 splat、云付费）：https://apps.apple.com/us/app/scaniverse-3d-scanner/id1541433223
- RealityScan 移动版文档（iOS 下载 OBJ、Android GLB）：https://dev.epicgames.com/documentation/realityscan-mobile/realityscan-1-5-version
- Polycam（App Store 描述：OBJ/DAE/FBX/STL/DXF/PLY/ESX）：https://apps.apple.com/us/app/polycam-3d-scanner-modeling/id1532482376
- Luma 3D Capture（App Store 更新说明：Genie 停服）：https://apps.apple.com/us/app/luma-3d-capture/id1615849914
- Record3D（导出 FBX/glTF/OBJ/PLY 序列）：https://apps.apple.com/us/app/record3d-3d-videos/id1477716895
- 3D Scanner App 官网：https://www.3dscannerlidar.com/

### AI 图生 3D 定价

- Tripo 开发者定价（图生 3D 无贴图/贴图、附加项）：https://developers.tripo3d.ai/zh/pricing
- Meshy API 定价（Image to 3D mesh only 起）：https://docs.meshy.ai/en/api/pricing
- Rodin V2.5（Krea API 文档）：https://www.krea.ai/docs/api-reference/3d/rodin-v25
- 腾讯混元 3D（腾讯云 API 文档）：https://intl.cloud.tencent.com/zh/document/product/1284/75281

### 处理工具

- glTF-Transform（优化/简化/meshopt）：https://gltf-transform.dev/
- Blender（headless 归一化/减面/顶点 AO）：https://www.blender.org/
- OpenUSD（USDZ 解析）：https://openusd.org/
- three.js（前端加载/预览）：https://threejs.org/

### CC0/免费资产

- Kenney：https://kenney.nl/
- Quaternius：https://quaternius.com/
- Poly Haven：https://polyhaven.com/
- ambientCG：https://ambientcg.com/

## 8. 外部事实与当前设计边界

| 主题 | 外部事实 | 当前设计 |
|---|---|---|
| 扫描输入 | 第三方 App 可导出 GLB/USDZ/OBJ；Object Capture 需原生链路 | 不接收扫描文件；模型生成只接受照片与文本 |
| 模型格式 | GLB 是外部 Web 网格的常用格式，可 meshopt/KTX2 压缩 | 只有受限 Clay TSX → IR v2；无 GLB/USDZ/外部网格 |
| 照片→3D | AI 图生 3D 与 COLMAP 都是外部可选服务 | 不调用图生 3D/摄影测量；AI 只创作 Clay TSX |
| 资产来源 | CC0 模型库与参数化生成可产出外部 GLB | 内容库为 21 个 canonical Clay 配方；不引入外部资产 |
| 导入 UX | 文件选择、分片上传、归一化、失败恢复是一套外部链路 | 当前无扫描导入入口；`/scan` 是条码扫描，不是 3D 扫描 |

## 9. 边界与相关文档

本文只记录外部扫描、照片→3D 与外部资产能力；当前模型生成不接受 GLB/USDZ/OBJ/扫描文件，内容链只有受限 Clay TSX → IR v2。当前模型语义见[模型系统](../architecture/backend/model-system.md)，生成流程见[模型生成](../architecture/backend/model-generation.md)，平台能力见[3D 与 PWA](./3d-and-pwa.md)。
