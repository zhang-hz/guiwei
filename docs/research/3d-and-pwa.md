# iOS 3D 扫描、Web 3D 与 PWA 平台能力边界

本文回答 iOS 上有哪些 3D 扫描与 AR 能力、Web 3D 有哪些可选技术路线、PWA 能覆盖哪些平台能力，以及这些外部能力与当前模型链的边界。它位于外部平台能力研究层，不构成当前设计依据。相邻文档：[渲染性能](./rendering-performance.md)、[性能观测](./performance-observability.md)、[扫描导入研究](./scan-import-apps.md)、[模型系统](../architecture/backend/model-system.md)。

> **当前模型链边界**：模型内容由受限 Clay TSX 编译为 Clay Scene IR v2，经 `@guiwei/clay-render` 生成五视图；**不引入 WASM/几何引擎，不接收 GLB/USDZ/OBJ/扫描文件，不使用摄影测量或图生 3D 网格**。本文的扫描链路、GLB/USDZ 工具链、摄影测量、Draco/meshopt/KTX2 与 AR 预览均作为外部选项与背景保留；当前采用/不采用在 §5、§6 明确。
>
> 标记约定：**已验证** = 有 Apple 官方或权威一手来源；**推测/需真机验证** = 依据规范、经验或交叉推断，公开资料未给出确定结论。平台版本号与 WWDC 场次是外部事实标识，不代表本文的写作时间。

## 0. 核心结论（外部事实）

1. **扫描只在原生侧闭环**：iOS 17 起 Object Capture 已能“拍摄 + 设备端重建 → USDZ”，但完整链路要求 LiDAR 机型（iPhone 12 Pro 及后续 Pro、iPad Pro 2020+）。PWA 拿不到 LiDAR/深度，也不能本地重建（WebXR 在 iOS Safari 不可用）。若走扫描链路，原生伴生 App 是唯一完整入口；**当前模型链不采用扫描输入**。
2. **Web 3D 的当前基础是 three.js + react-three-fiber（WebGL 2）**：柜体场景与 `@guiwei/clay-render` 共用 three.js 渲染能力。GLB/glTF、USDZ、`<model>`、`<model-viewer>` 是外部资产与外部查看方案；**当前模型格式是 IR v2，不是 GLB**。
3. **PWA 能覆盖大部分产品面**：安装到主屏、Web Push（仅主屏 Web App）、约 60% 磁盘配额 + 持久化请求、WebGL2、相机与文件选择。不能覆盖：LiDAR/深度、ARKit/WebXR、后台上传/同步、触觉、App Store 分发、`beforeinstallprompt`。
4. **外部 GLB 资产预算只是参考**：柜内场景 ≤150k 三角面、≤60 draw calls、单品 6–15k 面/512 纹理等是外部网格方案的工程经验值；当前验收以 DPR 2x、MSAA、实时阴影、draw call ≤35、硬件帧时间与 IR 构建正确性为准，不按外部资产预算裁剪当前几何。
5. **物品模型不由扫描决定**：衣物、书堆、玩具等低纹理/可变形/反光物体是 Object Capture 的已知弱项；“可调颜色/大小”更适合参数化或程序化模型。当前模型由 AI 创作受限 Clay TSX，经统一编译器与渲染实现产出，扫描只作为外部背景。

## 1. Apple 3D 扫描链路（外部能力）

### 1.1 Object Capture 能力与限制

| 维度 | 事实 | 核验 |
|---|---|---|
| iOS 端完整链路 | Object Capture 将“拍摄 + 设备端重建”带到 iOS：环绕拍摄 → 设备本地重建 → 几分钟产出 USDZ；Apple 提供 iOS 示例 App 源码 | 已验证 [WWDC23-10191](https://developer.apple.com/videos/play/wwdc2023/10191/) |
| LiDAR 作用 | 有 LiDAR 的机型可用深度点云辅助重建低纹理物体；Guided Capture 自动拍摄、给出补拍提示、提示是否翻面；建议分 3 段（上/中/下）拍摄 | 已验证 同上 |
| 拍摄限制 | 最佳对象：10 cm – 2 m、哑光、纹理丰富、静止、可完整环绕；避免反光、透明、很薄的结构 | 已验证 同上 |
| 区域模式 Area Mode | 跳过 bounding box，直接开始捕获，适合 2.5D 表面（墙面、地形、靠墙浮雕）；支持 iPhone 12 Pro 及后续、iPad Pro 2021+ | 已验证 [WWDC24-10107](https://developer.apple.com/videos/play/wwdc2024/10107/) |
| Mac 侧增强 | Quad Mesh 输出（带 edge loop，便于 Blender 再编辑）、最高 16K 纹理、统一内存大时最多 2000 张图、`PhotogrammetrySample` Data Loading API | 已验证 同上 |
| 输出格式 | iOS 端重建产出 USDZ；框架为 RealityKit `PhotogrammetrySession` / `PhotogrammetrySample`（iOS 17+、macOS 12+） | 已验证 官方 API 文档 |
| 输出可直接进 | RealityKit、Reality Composer Pro、Quick Look、visionOS；USDZ 打包几何/材质/纹理/动画 | 已验证 [WWDC26-215](https://developer.apple.com/videos/play/wwdc2026/215/) |

外部结论：

- iOS 本地重建可行，但只在原生 App 内、且基本要求 LiDAR 机型；非 LiDAR 机型只能“拍图 → 服务端重建”。
- Object Capture 对家庭收纳物品（衣物/书/毛绒玩具）不友好：低纹理、可变形、反光/透明是硬伤；扫描更适合硬质、有纹理、可环绕的物品。
- Apple 提供的是 API + 示例 App，不是面向普通用户的系统级扫描入口；PWA 无法调用该 API。
- 这些事实说明扫描能力的存在与边界，不构成当前模型链的输入。

### 1.2 iOS 26 / iOS 27 的变化

| 领域 | iOS 18 / WWDC24 | iOS 26 / WWDC25 | iOS 27 / WWDC26 |
|---|---|---|---|
| Object Capture | Area mode、Quad Mesh、16K、2000 图、Data Loading API | 未检索到 iOS 端 Object Capture 重大新 API（RealityKit 主要是空间配件跟踪、Manipulation、Environment Blending、Mesh Instances 等） | 未检索到 Object Capture 新 session；3D 重点是 RealityKit 27 的 Gaussian Splat 渲染、柔影/光照贴图、布料、导航网格、沉浸音频 |
| RealityKit | — | — | 3D Gaussian Splat 渲染 API（position/scale/rotation/opacity/球谐）、soft shadows、lightmap、physical space lighting、cloth simulation、navigation mesh、custom reverb mesh |
| Web 侧 3D | — | — | `<model>` HTML 元素登陆 iOS/iPadOS/macOS Safari（Safari 27）；visionOS 支持沉浸式网站环境；`dynamic-range-limit` 控制模型 HDR |

判断：扫描 API 在 iOS 17–27 间保持稳定；Safari 27 的 `<model>` 是外部查看能力的变量，不是当前模型格式的一部分。

### 1.3 服务端摄影测量方案（外部选项）

| 方案 | 作用 | 优点 | 代价/风险 | 许可 |
|---|---|---|---|---|
| **COLMAP**（SfM + MVS） | 照片 → 相机位姿 → 稠密点云 → 网格 | 工业标准、可脚本化、社区资料多 | 配置繁琐；低纹理物品成功率低；CPU 慢，GPU 需编译/驱动 | BSD 系，较友好（具体版本以官方为准） |
| **OpenMVS / OpenMVG** | 稠密重建 / MVS 补位 | 与 COLMAP 互补 | 参数敏感、维护活跃度一般 | 以官方许可为准（OpenMVS 社区版需确认） |
| **Meshroom / AliceVision** | 图形化摄影测量流水线 | 开箱即用、节点式 | 桌面 GUI 为主；AGPL-3.0，SaaS/分发前以许可确认为准 | AGPL |
| **3D Gaussian Splatting**（nerfstudio/gsplat + COLMAP poses） | 照片 → 3DGS | 视觉真实感强、训练比 NeRF 快；适合房间/柜内“扫描感” | 产出是 splat 非网格；Web 端查看需专用渲染器；与可调颜色/大小的网格体系不兼容 | 多为 Apache-2.0（nerfstudio）/ 以官方为准 |
| **Instant Meshes / Blender** | 重拓扑、减面、UV、烘焙 | 免费、headless 可自动化 | 需要写 Blender 脚本；质量依赖参数 | GPL/Blender 许可 |
| **AI 图生 3D**（Tripo3D、Meshy.ai 等） | 2–5 张照片或文本 → 模型 | 分钟级、成本低、适合“物品”而非“精确复刻” | 拓扑/UV 质量不稳定、可能需修；隐私/合规 | 商业 API |
| **托管摄影测量 API**（Polycam / Luma 等） | 免自建 | 快速验证 | 单价高、数据出境、锁定 | 商业 |

成本量级（检索时云价，需按供应商核价）：

| 项目 | 假设 | 单次成本 | 说明 |
|---|---|---|---|
| 服务端摄影测量（COLMAP dense） | 100–200 张 12MP，GPU 实例 | 约 $0.05–0.30 / 次 | 云 GPU $0.3–1.2/小时，单次 5–20 分钟；CPU 方案更便宜但 30–90 分钟 |
| 3DGS 训练 | 同上 + 10–30 分钟训练 | 约 $0.15–0.60 / 次 | 需先跑 COLMAP 位姿 |
| AI 图生 3D | 1 个物品 | 约 $0.05–0.50 / 模型 | 具体价格查各厂商官网 |
| 存储 | meshopt+KTX2 后约 0.3–2 MB/模型 | 1 万模型约 3–20 GB | 量级可忽略 |
| 带宽/CDN | 单次查看 1–3 MB | 视 CDN 方案 | — |

外部结论：服务端重建的硬成本不是瓶颈，质量与工程复杂度才是；家庭物品场景通常把“AI 低模”作为默认、把“扫描”留给高价值硬质物品。这不是当前模型链的输入。

## 2. Web 3D 查看（外部选项与当前基础）

### 2.1 方案对比

| 方案 | 定位 | 优点 | 缺点 | 与当前设计的关系 |
|---|---|---|---|---|
| **`<model>` 原生元素**（Safari 27 / iOS 27+） | Apple 原生 HTML 3D | 零依赖、平台渲染、USDZ、`stagemode="orbit"` 一行交互、`entityTransform` 自定义视角、内建动画播放、支持 `<a rel="ar">` 触发 AR Quick Look、可用 `<img>` 降级、visionOS 立体渲染 | 仅 Apple 平台；iOS 26（Safari 26）不支持；背景强制不透明；跨浏览器需 polyfill；无法做自定义 toon/SSAO 风格化；`usdcrush` 才能压 USDZ | 外部渐进增强选项，当前不采用 |
| **`<model-viewer>`** | Google 系 Web Component | glTF/GLB、PBR、Draco/meshopt/KTX2、poster、AR（Quick Look/Scene Viewer）、相机交互开箱即用 | 基于 three.js 封装；风格化/后处理难定制；包体额外；对“沙盘/柜内”复杂交互不够灵活 | 外部商品式预览选项，当前主场景不用 |
| **three.js** | 底层 WebGL2/WebGPU 引擎 | 完全可控：toon/clay/MatCap、SSAO/GTAO、接触阴影、实例化、LOD、后处理、WebGPU 可选 | 需自建加载、交互、性能治理 | 当前共享渲染实现的底层；内容来自 IR，不是 GLB |
| **react-three-fiber + drei** | three.js 的 React 渲染器 | 与 React/BS 前端状态天然集成；drei 提供 `ContactShadows`/`Environment`/`AccumulativeShadows`/`useGLTF` 等 | 抽象层增加调试成本；需注意 re-render 与性能 | 当前柜体场景使用的渲染组织方式 |

关键确认：Safari 27（随 iOS 27）才在 iPhone/iPad/Mac 上支持 `<model>`，Safari 26（iOS 26）没有；因此 iOS 26 用户必须走 three.js 基线。`<model>` 与 Quick Look AR 只是外部增强层，不是当前模型格式或入口。

### 2.2 USDZ ↔ glTF 工具链（外部资产）

外部母版方向通常是 glTF/GLB → 派生 USDZ（Quick Look/AR）：

```text
Blender（USDZ 导入 / 建模）
   ├─ 导出 GLB → gltf-transform（weld/join/simplify/meshopt/KTX2）→ Web(three.js)
   └─ 导出 USDZ → usdcrush（约 -75% 体积）→ Quick Look AR / <model>
```

| 工具 | 方向 | 用途 | 核验 |
|---|---|---|---|
| **Blender 4.x** | USDZ ↔ glTF | USD 导入 + glTF 导出；减面/UV/烘焙；可 headless 自动化 | 通用外部方案 |
| **Reality Converter**（Apple, Mac） | glTF/GLB/OBJ/FBX → USDZ | 官方转换器，生成 Quick Look 可用 USDZ | 已验证 [Apple AR 工具页](https://developer.apple.com/augmented-reality/tools/) |
| **usdcrush / usdrecord**（macOS USD 工具） | USDZ 内部压缩 / 渲染缩略图 | `usdcrush`：7.9 MB → 1.9 MB 且视觉无差；`usdrecord`：批量生成 fallback 图 | 已验证 [WWDC26-215](https://developer.apple.com/videos/play/wwdc2026/215/) |
| **Apple `usdzconvert`** | glTF/OBJ → USDZ | 命令行批处理 | 随 USD 工具安装 |
| **PyPI `usd2gltf` / Blender USD 导入** | USDZ → glTF | 反向导出（质量参差） | 需实测；不作为生产链路 |
| **glTF-Transform（CLI/JS）** | glTF 优化 | `optimize`、`meshopt`、`texture-compress`（KTX2）、`simplify`、`join`/`weld` | 已验证 [gltf-transform.dev](https://gltf-transform.dev/) |
| **gltfpack（meshoptimizer）** | GLB 压缩 | meshopt 压缩 + 顶点量化，解码器小、移动端快 | 已验证 [meshoptimizer](https://github.com/zeux/meshoptimizer) |
| **Draco** | 几何压缩 | 压缩率最高但需 WASM 解码、增加 CPU/首帧延迟 | 已验证 [google/draco](https://github.com/google/draco)；移动端通常 meshopt 优先 |

外部结论：

- USDZ 只适合作为外部交付格式（Quick Look AR / `<model>`），不作为母版：USDZ→glTF 的工具链不成熟，反向转换会破坏材质/坐标/动画。
- 外部 GLB 加载器通常组合 `GLTFLoader` + `MeshoptDecoder` / `DRACOLoader` + `KTX2Loader`；这些都需要外部资产与解码器。
- 纹理：KTX2/BasisU（ETC1S）适合移动端外部资产；当前 Clay 模型不依赖贴图。
- 当前模型链不保存 GLB/USDZ，也不加载 Draco/meshopt/KTX2 解码器；这些工具链仅作为外部背景。

### 2.3 外部 GLB 资产预算（参考）

| 层级 | 三角面 | 纹理 | 文件大小（meshopt+KTX2） | draw calls | 备注 |
|---|---|---|---|---|---|
| 柜内场景（总） | ≤150k（硬上限 250k） | 1024 atlas / 2048 合并 | ≤8 MB（首次可见部分 ≤3 MB） | ≤60 | 静态柜体合并；重复物品 InstancedMesh |
| Hero 物品（单件） | 20k–60k | 1024 | 1–3 MB | 1–3 | 仅 1 件可见 |
| 常规物品（单件） | 6k–15k | 512 | 200–500 KB | 1 | 90% 物品 |
| 远景/列表缩略 LOD | 1k–3k | 256 | 30–80 KB | 1 | 首屏先加载 |
| 柜体/房间底座 | 20k–40k | 1024 | 0.5–1.5 MB | 1–5 | 烘焙 AO 进顶点色/lightmap |

这些是外部 GLB 资产的工程预算，不是当前 IR 渲染的验收指标。当前性能门禁见 §3.4 与[渲染性能](./rendering-performance.md)：DPR 2x、MSAA、阴影、draw call ≤35、硬件帧时间。

### 2.4 iOS Safari Quick Look（USDZ AR）在 PWA 中的可用性

| 路径 | 原理 | 在 Safari 标签页 | 在 standalone PWA | 核验 |
|---|---|---|---|---|
| `<a rel="ar" href="x.usdz"><img></a>` | iOS 拦截为 AR Quick Look | 可用（Apple 官方推荐） | 需真机验证：历史版本存在 standalone 下无响应/白屏的 bug | 公开资料未给出确定结论 |
| `<model>` 外链 AR | Safari 27 把 model 包进 `rel="ar"` 链接 | iOS/iPadOS 可用 | 需实测 | 需真机验证 |
| 直接打开 `.usdz` URL | Quick Look 预览 | 可用 | 可能被当作下载/外部打开 | 需真机验证 |

外部失败处理（不是当前设计）：

1. PWA 内“在 AR 中查看”先尝试 `rel="ar"`；失败/超时（`visibilitychange` 未触发）时降级为“在 3D 视图中查看”；
2. iOS 27+ 用 `<model>` 内嵌作为 AR 入口的增强；
3. 若 AR 是核心卖点，原生 App 兜底（ARKit/RealityKit 放置）。

## 3. 风格化渲染参考

### 3.1 视觉目标拆解

“模型风”= 低多边形/平整色块 + 干净倒角 + 强 AO 层次 + 柔和接触阴影 + 轻微边缘光 + 正交/长焦 + 浅色地台与纯色背景；“微缩沙盘”= 正交或长焦（fov 20–30°）+ 地台 + 人物/物品比例感 + 低饱和暖色 + 景深暗示（不要真 DOF）。核心是像玩具模型而不是像照片：不要 PBR 写实贴图，靠几何、AO、光影层次。

这些是视觉参考原则；当前共享渲染从 IR 构建几何与材质，灯光、相机与预设由 `@guiwei/clay-render` 统一，不能按端另写一套。

### 3.2 配方分层

| 层 | 做法 | three.js 实现 | 移动端代价 |
|---|---|---|---|
| 基础材质 | 无贴图纯色 / 顶点色；高粗糙度塑料/陶土感 | `MeshStandardMaterial`（roughness 0.7–0.9, metalness 0）或 `MeshToonMaterial`（3–4 阶 gradientMap）+ `MeshMatcapMaterial` | 低 |
| 倒角 | 几何本身做 bevel；不要靠法线贴图造假 | 外部资产用 Blender Bevel/Subdivision；three 内用 `RoundedBoxGeometry` | 低（面数换质感，需预算） |
| 主光 | 暖色方向光 + 冷色补光，柔和阴影 | `DirectionalLight` + `HemisphereLight`；`renderer.shadowMap.type = PCFSoftShadowMap`（或 `VSMShadowMap`）；shadow map 1024，紧包围盒 | 中（1 个光源即可） |
| 环境光/IBL | 影棚式环境反射（塑料高光） | `RoomEnvironment` + `PMREMGenerator`，`envMapIntensity 0.6–0.9` | 低（一次性烘焙） |
| AO | 层次感的关键 | 烘焙 AO 到顶点色/lightmap（首选）；动态用 `GTAOPass`/`SSAOPass` 半分辨率 | 烘焙≈0；SSAO 高 |
| 接触阴影 | “放在地台上”的关键 | drei `<ContactShadows>` 或 three 官方 `webgl_shadow_contact`（正交相机渲染深度→模糊贴到地面） | 低（每帧 1 次低成本 RT，可静态化） |
| 边缘光 | 模型轮廓“提亮” | 自定义 fresnel：`rim = pow(1.0 - abs(dot(N, V)), p)` 加到 emissive（`onBeforeCompile`）；或 `MeshPhysicalMaterial` 的 `sheen` | 低 |
| 描边（可选） | 卡通/微缩模型感 | 反向外扩壳（BackSide + scale 1.02）或 `EdgesGeometry` + `LineSegments` | 低（面数×2，慎用于大场景） |
| 地台/背景 | 沙盘感 | 圆角圆柱/Cylinder 地台 + 纯色/渐变背景；关闭网格与坐标轴 | 低 |
| 相机 | 微缩比例 | `OrthographicCamera`（等距）或 `PerspectiveCamera(fov 22–28)` + 轻移轴感；限制 orbit 俯仰角 | 低 |
| 色调 | 统一质感 | `ACESFilmicToneMapping` + `outputColorSpace = SRGBColorSpace`；toon 用 `NoToneMapping` 保持平涂 | 低 |
| 景深 | 微缩感暗示 | 不做真 DOF；用 CSS 径向渐变暗角 + 地台阴影渐变替代；确需时半分辨率 BokehPass | 高（iOS 不建议） |
| 粒子/尘埃 | 氛围 | 可选，限制在 50–100 个点 | 低 |

### 3.3 外部资产代码骨架

以下骨架面向外部 GLB/烘焙 AO 资产，不是当前 IR 渲染实现的契约；当前共享渲染不读取 Blender 顶点色 AO，也不执行这些加载与材质分支。

```ts
// 外部资产示例：纯色 + 烘焙 AO 顶点色 + 轻边缘光
const mat = new THREE.MeshStandardMaterial({
  color: 0xf2efe6, roughness: 0.82, metalness: 0.0,
  vertexColors: true,
  envMapIntensity: 0.7,
});
mat.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    `#include <emissivemap_fragment>
     float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition))), 3.0);
     totalEmissiveRadiance += vec3(1.0, 0.96, 0.88) * rim * 0.18;`
  );
};
```

```ts
// 外部资产示例：微缩沙盘场景
const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, 0.1, 100);
camera.position.set(6, 7, 9); camera.lookAt(0, 0, 0);

renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const key = new THREE.DirectionalLight(0xfff2e0, 2.2);
key.position.set(4, 8, 6);
key.castShadow = true;
key.shadow.mapSize.set(1024, 1024);
key.shadow.camera.left = key.shadow.camera.bottom = -6;
key.shadow.camera.right = key.shadow.camera.top = 6;
key.shadow.bias = -0.0008;
scene.add(key, new THREE.HemisphereLight(0xdfe9ff, 0x8a7f70, 0.8));
```

### 3.4 性能取舍

1. **烘焙 AO / 顶点色优先于动态 SSAO**（iPhone 上 SSAO 掉帧明显）。
2. **静态接触阴影贴图**优先于每帧计算（场景/柜子不动时渲染一次即可）。
3. **Standard + 烘焙 AO** 适合“可调颜色”场景（换色只改材质颜色）；MatCap 在纯展示态便宜，但交互/换色受限。
4. 着色器数量：≤6 种材质变体；同一材质可复用。
5. **不得关闭抗锯齿、阴影或降低 DPR 换性能**；移动端优先用烘焙 AO、静态接触阴影、按需渲染与资源释放，画质不变量（DPR 2x、MSAA、实时阴影）不降级。软件渲染器的帧率不能作为降低画质的依据。
6. 3D 页面必须由 `ops test` 编排的性能检查验证，并检查固定/绝对定位元素不遮挡可交互区域。

### 3.5 可参考的产品/视觉案例

| 参考 | 借鉴点 | 链接 |
|---|---|---|
| Polycam Web 查看器 | 真实扫描的干净影棚呈现、加载态/缩略图策略 | https://poly.cam/ |
| IKEA Kreativ | 房间扫描 → 3D 空间的动线与引导 UX | https://www.ikea.com/us/en/home-design/ |
| Tiny Glade | 陶土/黏土色调 + 柔和光 + “手工模型”质感 | https://tinyglade.com/ |
| Townscaper | 玩具模型比例、纯色块、正交视角 | https://townscaper.com/ |
| Monument Valley | 等距视角、低饱和高级感配色 | https://www.monumentvalleygame.com/ |
| Sketchfab “clay render” 标签 | 大量 clay/MatCap 打样可直接做视觉参考 | https://sketchfab.com/tags/clay-render |

视觉判断：项目“液态玻璃 UI + 3D 沙盘”的组合适合 3D 内容低饱和、暖中性、无写实贴图，让玻璃 UI 的高光/折射成为视觉主角；3D 场景只做轮廓与空间层次（AO/接触阴影）。

## 4. iOS 26 / 27 PWA 能力矩阵（Safari）

基准：iOS 26 对应 Safari 26，iOS 27 对应 Safari 27。下表“PWA”指已“添加到主屏幕”并以 standalone 运行的 Web App。

### 4.1 安装、外观、系统集成

| 能力 | 支持 | 说明 / 坑 | 核验 |
|---|---|---|---|
| 添加到主屏幕（Safari） | 长期支持 | 用户需手动“分享 → 添加到主屏幕” | 已验证 |
| 添加到主屏幕（Chrome/Edge/Firefox on iOS） | iOS 16.4+ | 走各自分享菜单 | 已验证 |
| **iOS 26：加入主屏默认以 Web App 打开** | iPadOS/iOS 26 | WebKit 称“零安装要求”；用户可在分享菜单关闭“作为 Web App 打开” | 已验证 [WebKit Safari 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) |
| `display: standalone` | iOS 11.3+ | `fullscreen`/`minimal-ui` 在 iOS Safari 不支持 | 已验证 |
| 自动安装提示 `beforeinstallprompt` | 不支持 | iOS 无此事件，必须自绘“如何安装”引导 | 已验证 |
| manifest `id` | iOS 16.4+ | 支持同一站点多次安装 | 已验证 |
| manifest `shortcuts` | iOS 不生效 | macOS Safari 17.4 起支持 | 已验证 |
| 图标 | iOS 15.4+ | manifest icon 仅在无 `apple-touch-icon` 时使用；`purpose` 需 `any`/未设置 | 已验证 |
| 启动屏 | 手动 | 无 manifest 启动图；需 `apple-touch-startup-image` + media query 适配各分辨率 | 机制已验证，iOS 26 细节需真机 |
| 应用名 | 支持 | `apple-mobile-web-app-title` 生效 | 已验证 |
| 主题色 / 状态栏样式 | iOS 26+ 主屏不生效 | `theme-color` 不再作用于主屏 Web App 顶部区域；`apple-mobile-web-app-status-bar-style` 已废弃且 `black-translucent` 会让系统顶部取色/去模糊机制整体失效。颜色控制改由页面顶部 fixed 元素提供（§4.5） | 已验证（iOS 18 与 iOS 26+ 分界） |
| 从 App Store 分发 | 不支持 | PWA 不进 App Store | 已验证 |

### 4.2 通知与后台

| 能力 | 支持 | 说明 | 核验 |
|---|---|---|---|
| Web Push | iOS 16.4+ | 仅主屏 Web App；Safari 标签页中 `Notification` 未定义；必须用户手势后立即调用；每条 push 必须展示可见通知，否则 Safari 撤销权限；无需 Apple Developer Program；服务端需能访问 `*.push.apple.com` | 已验证 [WebKit Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) |
| Declarative Web Push | iOS 18.4+ | push 载荷即通知 JSON，无需 SW 展示；旧浏览器回退到 SW `push` 事件 | 已验证 [WebKit Declarative Web Push](https://webkit.org/blog/16535/meet-declarative-web-push/) |
| Badging API（图标角标） | iOS 16.4+ | 仅主屏 Web App | 已验证 |
| 通知按钮/快捷回复/图片/振动模式 | 不支持 | 只能点击打开 App | 已验证 |
| Background Sync / Periodic Sync / Background Fetch | 不支持 | 离线队列只能在 App 打开时补发 | 已验证 |
| 后台上传/下载 | 不支持 | 大文件上传必须前台完成；锁屏/切后台会中断 | 已验证 |
| Service Worker | iOS 11.3+ | standalone 内可用；静态路由 API iOS 27 起支持 | 已验证 [Safari 27](https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-safari-27-beta/) |
| 导航预加载 | iOS 15.4+ | — | 已验证 |

### 4.3 存储、相机、硬件

| 能力 | 支持 | 说明 | 核验 |
|---|---|---|---|
| Cache API / IndexedDB | 支持 | 离线缓存模型的首选 | 已验证 |
| OPFS（`navigator.storage.getDirectory`） | Safari 16.4+ | 适合大模型二进制缓存；iOS 行为需实测 | 需真机验证 |
| 存储配额 | iOS 17+ | 约磁盘 60%/origin；主屏 Web App 同配额 | 已验证 [WebKit Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/) |
| 持久化 `navigator.storage.persist()` | iOS 15.2+ | Safari 按启发式决定；不保证成功 | 已验证 |
| 7 天驱逐规则 | 有例外 | Safari 标签页 7 天无交互清 script-writable 存储；主屏 Web App 用“实际使用”独立计数，但仍可能因配额/存储压力被驱逐 | 规则已验证，实际需真机 |
| 相机 `getUserMedia` | iOS 11+ | 可做扫码/拍照引导；standalone 内可用性随版本改善；无深度/LiDAR | 基础已验证，standalone 需真机 |
| `<input type="file" capture>` | 支持 | iOS 直接拉起相机；HEIC 上传行为在 Safari 27 有修复 | 支持，行为需实测 |
| 深度数据 / LiDAR / ARKit | 不支持 | Web 无任何 ARKit/深度 API；WebXR 不可用 | 已验证 |
| WebXR Device API | 不支持 | Safari on iOS 至 27.2 不支持；桌面 Safari 默认关闭 | 已验证 [caniuse](https://caniuse.com/webxr) |
| WebGPU | Safari 26+ | Safari 26 起支持 WebGPU（Apple 平台）；three.js WebGPU renderer 可用于实验，生产先用 WebGL2 | 已验证 [WebKit Safari 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) |
| WebGL2 | Safari 15+ | 当前主渲染路径 | 已验证 |
| **`<model>` 3D 元素** | iOS 27+ | 见 §2.1；iOS 26 无 | 已验证 |
| AR Quick Look（`rel="ar"`/USDZ） | 公开资料未给出确定结论 | Safari 内可用；standalone PWA 内需真机验证 | 需真机验证 |
| Vibration API / 触觉 | 不支持 | iOS Safari 无 `navigator.vibrate`；无法触达 Taptic Engine | 已验证 |
| 屏幕常亮 Screen Wake Lock | iOS 16.4+（主屏 App 18.4+） | 扫描引导/长任务有用 | 已验证 |
| Web Share | iOS 12.2+ | 分享模型链接 | 已验证 |
| Web Bluetooth / NFC / USB | 不支持 | 需原生 | 已验证 |
| `getInstalledRelatedApps` | 不支持 | PWA 无法检测原生 App 是否已安装 | 已验证 |
| 剪贴板 | 支持（需手势） | — | 已验证 |

### 4.4 视口 / 键盘 / 输入坑（3D 场景高频）

1. **`viewport-fit=cover` + `env(safe-area-inset-*)` 必配**；standalone 没有浏览器 chrome，但仍有刘海/底部 Home 指示条。
2. **`100vh` 在 iOS 上是“大视口”**，URL 栏/键盘会盖住内容 → 用 `100dvh`（Safari 16.4+）或 `visualViewport` 监听。
3. **键盘弹出**：iOS 不缩 layout viewport（只缩 visual viewport），固定底部输入框会被键盘盖住 → 用 `window.visualViewport` 的 `height`/`offsetTop` 做位移；`interactive-widget` 不支持。
4. **输入框字号 <16px 会触发自动放大** → `font-size: 16px+` 或 `maximum-scale=1`（后者伤可访问性，谨慎）。
5. **3D canvas 触摸冲突**：canvas 上设 `touch-action: none`，否则拖拽旋转模型会带动页面滚动/回弹；页面滚动容器要 `overscroll-behavior: contain`。
6. **长按/双击**：`-webkit-touch-callout: none`、`user-select: none` 处理长按菜单；双击缩放会打断 3D 交互。
7. **standalone 内 `window.open`/外链**：会以 in-app 浏览器打开，无“新标签页”概念；AR/支付等外部流程需设计返回路径。
8. **性能与玻璃 UI 叠加**：`backdrop-filter` 在 3D canvas 上方实时合成很贵；3D 在后台/不可见时 `requestAnimationFrame` 节流（`IntersectionObserver` + `document.visibilityState`）。
9. **DPR 封顶**：iPhone DPR=3，canvas 按 DPR 3 渲染是灾难；使用 `Math.min(dpr, 2)`。
10. **PWA 独立存储**：安装后的 Web App 与 Safari 标签页是独立存储，用户可能需要重新登录（认证 token 不能假设共享）。


### 4.5 顶部状态栏区域取色与系统模糊（iOS 26+ 主屏 Web App）

主屏 Web App 的状态栏区域不属网页绘制面，网页只能提供颜色输入。iOS 26 起行为变化：

- **`theme-color` 不再对主屏 Web App 生效**，`apple-mobile-web-app-status-bar-style` 同时
  被废弃，没有“状态栏背景色”的公开 API；原生侧 `UIScrollEdgeEffect` 也不对 Web 开放。
- **系统顶部区域取色来源**：WebKit 在页面顶边中央往内 4px 处做一次命中测试，命中元素
  （或其 fixed/sticky 祖先）成为候选；候选边框盒两个方向都 >10px、宽度接近满屏、
  `opacity ≥ 0.1` 时，颜色取该元素 **computed `background-color`**（不是绘制像素），
  alpha ≥0.75 按实色处理。没有候选时退回页面根/`body` 背景色，并保留顶部的渐进模糊。
- **模糊与颜色是同一个开关**：系统只在“顶部存在可见 color extension view”时收起顶部
  模糊；这也是为什么只改根背景色能改变条带颜色、却不能去掉模糊。
- **候选释放**：只有候选元素从布局中消失（不再渲染）才释放 edge；`opacity: 0`、
  `visibility: hidden` 会保留上一次 edge，`display: none` 必须配合 `transition-behavior`
  等离散动画时才有确定时序。
- **`black-translucent` 是反例**：edge-to-edge 下 `_obscuredInsets.top` 为 0，系统不会创建
  顶部 extension view，上述机制整体失效。主屏 Web App 需要把状态栏区域“交还”平台
  （不使用 `black-translucent`），页面内容从状态栏下方开始。
- **iOS 18 及更早**：主屏 Web App 顶部区域由 `theme-color`（无 meta 时取 manifest
  `theme_color`）决定；Safari 标签页与 Android 也消费 `theme-color`。因此 `theme-color`
  同步应保留，作为旧系统/其它浏览器的兜底。

**零像素取色元素**：候选元素需要“有颜色”，但不应该真的画出可见像素。把
`background-clip: text`（含 `-webkit-` 前缀）用在**空元素**上：computed style 仍保留
`background-color`，而背景被裁剪到不存在的文本区域，因此一个像素都不绘制。元素还需要
`position: fixed; top: 0; left: 0; right: 0; height: >10px; z-index` 高于页面内容；
`pointer-events: none` 不抢命中区。这是对 WebKit 当前内部实现的利用，不是公开契约，
系统版本变化后可能失效；失效时回退为「根背景色 + 页面顶部同色」的次优方案。

**与页面背景的衔接**：系统条带是一块平坦实色，页面背景若是设计渐变，接缝处仍会出现
“平坦单色 vs 立即变亮”的断层。页面背景必须在顶部先以同一颜色平铺一段，再平滑过渡到
设计渐变；颜色只在页面外底色 token（`--surface-underpage`）定义一次，随表面基调与主题
变化。深色取景表面（camera/scan）是整层实色，不存在渐变接缝。

**验收边界**：headless WebKit 没有 iOS 系统层，只能验证“元素契约、零像素（移除前后
逐像素一致）、页面顶部与元素同色且过渡平滑”，不能证明系统条带颜色与模糊是否变化。
真机验收需要主屏 Web App 截图逐列比较状态栏带与页面首行（目标 ≤2/255）、滚动时无模糊，
并覆盖亮色/暗色主题与深色取景页；记录 iOS 版本与安装态。

来源：Modern Web Weekly #80 的 iOS 26/27 实机测试（<https://modernwebweekly.substack.com/p/so-whats-up-with-the-ios27-blur>）；
WebKit 源码级判定分析（<https://zenn.dev/uakihir0/articles/260920-ios27-pwa-blur>）；
`background-clip: text` 零像素实机验证（<https://qiita.com/na-trium-144/items/0add98a80ca2391e3f17>、<https://github.com/FreshRSS/FreshRSS/pull/9382>）；
旧系统 `theme-color` 取色实测（<https://openpwa.net/zh/lab/behaviour/status-bar-colour-source/>）。

## 5. 外部模型管线与当前模型链

### 5.1 当前模型链（非扫描/GLB 方案）

```text
目标文字/参考图片/尺寸与颜色约束
  → AI 创作受限 Clay TSX Source
  → 编译（安全、确定性、IR v2、技术门禁、测量）
  → 五视图渲染（hero + front + right + back + left）
  → AI 多模态视觉自检
  → drafting：写入内容 revision
  → 用户预览确认 → 物品绑定
```

- 15 类基础形状：Group、Box、Cyl、Sphere、Lathe、Torus、Circle、Plate、Wedge、Capsule、Tube、Cable、Strap、Frame、Coil；没有独立几何引擎，也不提供布尔、扫掠、放样、壳体或 CSG 运算。
- 5 个工具：`clay.docs.read`、`clay.source.read`、`clay.compile`、`clay.render`、`clay.source.submit`；6 阶段：authoring → validating → compiling → rendering → reviewing → drafting。
- 当前模型不引入 WASM/几何引擎，不读取 GLB/USDZ/OBJ，不执行 Draco/meshopt 解码。
- 详细契约见[模型系统](../architecture/backend/model-system.md)、[模型格式](../architecture/backend/model-format.md)、[模型生成](../architecture/backend/model-generation.md)。

### 5.2 外部 GLB/USDZ 管线（不采用）

```text
[原生伴生 App（可选，LiDAR 机型）]                [PWA（所有 iOS 26+）]
Object Capture 拍摄+设备端重建                      多角度拍照引导（6–12 张/物品）
        │ USDZ（几分钟）                                   │ HEIC/JPEG（原图）
        ▼                                                  ▼
   presigned multipart 直传 R2/S3（可断点续传） ◄────── 直传（tus/分片）
        │ 上传完成 → POST /jobs（幂等 key = hash）
        ▼
   任务队列
   ├─ [扫描链] Blender headless：USDZ 导入 → 减面/UV → 烘焙 AO → glTF 导出
   ├─ [拍照链] COLMAP/OpenMVS 或 AI 图生 3D → 网格 → 清理/重拓扑
   ├─ 生成多级 LOD
   ├─ gltf-transform：weld/join/simplify + meshopt + KTX2 + 顶点 AO
   ├─ 缩略图：usdrecord（USDZ）或 Blender 离屏渲染 → WebP/AVIF
   └─ 写 manifest（hash、尺寸、LOD、材质参数、颜色槽）
        ▼
   对象存储 + CDN（immutable hash URL，Cache-Control: 1y）
        ▼
   前端加载：poster → LOD-低 → LOD-高（可视区预取）→ Cache Storage/OPFS 缓存
   渐进增强：iOS 27+ <model> / Quick Look AR（USDZ 派生品）
```

外部工程要点：

- 上传：客户端做 EXIF 校正与长边限制；分片 + 失败重试；计算 chunk hash 指纹，避免重复任务。
- 幂等/去重：以“用户 + 图片集 hash + 模板版本”为任务键。
- 质量闸门：上传前检测模糊（拉普拉斯方差）、数量、覆盖角度；服务端重建失败时返回可读原因。
- 坐标系：统一 Y-up、米制，导出时用 `usdzconvert`/Blender 修正（RealityKit 与 Blender 坐标系不同）。
- USDZ 派生：Web 母版 GLB → Reality Converter/`usdzconvert` → `usdcrush` 压缩 → AR Quick Look / `<model>`。
- CDN 缓存：模型内容寻址（`/m/{sha256}.glb`）→ 长缓存；manifest 短缓存 + ETag；按设备能力分档。

### 5.3 外部资产包参考（不采用）

| 内容 | 数量 | 单件预算 | 小计 | 加载策略 |
|---|---|---|---|---|
| 收纳容器（盒/筐/抽屉/鞋盒） | 5 | 8–15k 面，512 KTX2，250–450 KB | 约 1.8 MB | 首屏预载 |
| 常见物品（书堆/衣物卷/鞋/玩具车/水杯/锅具） | 12 | 6–12k 面，512，200–400 KB | 约 3.5 MB | 可视区/点击时加载 |
| 柜体 | 1 | 30k 面，1024 atlas，1.2 MB | 1.2 MB | 首屏预载 |
| 房间底座 + 地台（沙盘） | 1 | 20k 面，512，0.6 MB | 0.6 MB | 首屏预载 |
| 缩略图/贴图 fallback | 18 | WebP/AVIF | 约 0.5 MB | 首屏 |
| **合计** | — | — | **约 7.6 MB** | 首屏可交互 <2.5 s（4G） |

这是外部 GLB 资产包的数量级参考，不是当前内容库。当前内容库由 21 个 canonical Clay 模型与 AI 生成的 revision 组成。

### 5.4 外部几何压缩选项（当前不采用）

| 能力 | 作用 | 外部代价 | 当前边界 |
|---|---|---|---|
| meshopt | 顶点/索引压缩，移动端解码快 | 需要外部加载器与压缩资产 | 当前几何由 IR 参数生成，无压缩资产 |
| Draco | 几何压缩率最高 | 需要 WASM 解码器，增加 CPU/首帧延迟 | 不引入 WASM |
| KTX2/BasisU | GPU 压缩纹理 | 需要 transcoder 与贴图资产 | 当前模型不依赖贴图 |
| 3DGS/NeRF | 照片重建的 splat 表示 | 专用渲染器、与网格内容体系不兼容 | 当前不使用 |

**当前模型不引入 WASM/几何引擎**。形态表达由 15 类基础形状、参数、组合与近似完成；需要新形态时走形状准入，而不是引入外部几何内核。

## 6. 平台能力边界与当前设计边界

### 6.1 PWA 能做 / 不能做（外部平台事实）

| 能做 | 不能做（需原生 App 或降级） |
|---|---|
| 目录/物品管理、柜内 3D 浏览与交互、风格化渲染 | LiDAR/深度采集、Object Capture、设备端重建 |
| 多角度拍照引导 + 上传（前台） | 后台上传/断点续传、Background Sync |
| Web Push 提醒（仅主屏 Web App）、角标 | 通知按钮/快捷回复、静默推送 |
| 离线 shell + 模型缓存（Cache/OPFS） | 保证不被驱逐（只能申请 persist） |
| USDZ Quick Look AR（需真机验证）、iOS 27 `<model>` | ARKit 世界追踪/平面放置、WebXR |
| 传感器：相机、定位、屏幕常亮、分享 | 触觉、蓝牙/NFC/USB、App Store 分发、检测已装原生 App |

这些是 PWA 平台能力，不是当前产品功能清单；当前入口与范围以设计文档为准。

### 6.2 当前采用与不采用

| 能力 | 当前采用 |
|---|---|
| PWA（iOS 26+ 主屏 Web App）作为主形态 | 采用 |
| three.js + react-three-fiber（WebGL 2）作为渲染基础 | 采用 |
| Clay Scene IR v2 + `@guiwei/clay-render` + 五视图 | 采用 |
| 扫描/原生伴生 App、Object Capture、USDZ | 不采用 |
| GLB/USDZ/OBJ 导入、外部网格资产 | 不采用 |
| 摄影测量、AI 图生 3D 网格、3DGS | 不采用 |
| WASM/几何引擎、Draco/meshopt/KTX2 解码 | 不采用 |
| `<model>`、`<model-viewer>`、Quick Look AR | 不采用；仅作外部资料 |
| WebGPU 第二渲染后端 | 不采用；当前 WebGL 2 |
| Web Push / 离线缓存 / PWA 安装 | 采用平台能力；具体产品入口以设计文档为准 |

## 7. 公开资料未覆盖、需真机验证的边界

| 问题 | 影响 | 验证方式 |
|---|---|---|
| iOS 26/27 standalone PWA 中 `rel="ar"` / `<model>` 触发 AR Quick Look 是否可用 | 外部 AR 方案是否成立 | 真机（iOS 26.x 与 27.x 各一台）+ 记录行为 |
| iOS 26+ 主屏 Web App 顶部条带取色/系统模糊是否按 §4.5 机制工作（含滚动、三主题、深色取景页） | 顶部接缝是否真正消除 | 真机主屏 Web App 截图逐列比较状态栏带与页面首行（≤2/255）+ 滚动录屏；记录 iOS 版本与 `env(safe-area-inset-top)` |
| Safari 27 `<model>` 在 iOS 26 设备是否可通过 polyfill 达到可用体验 | 外部渐进增强范围 | W3C model 示例/polyfill 实测 |
| Object Capture 在 iOS 26/27 是否静默改进（重建时长/质量/输出格式） | 外部扫描质量预期 | 同场景同设备对比 iOS 17/18 样例 |
| three.js 在 iPhone（Safari 26/27）的 WebGL2 真实帧预算 | 当前场景预算 | 真机 Instruments/帧率采样 |
| OPFS 在 iOS standalone 的容量与稳定性 | 外部模型缓存策略 | 真机写 200 MB 压力测试 |
| Web Push 在 iOS 26/27 的实际送达率与权限回收条件 | 提醒功能设计 | 小范围灰度 |
| 服务端 COLMAP 对家庭物品的成功率 vs AI 图生 3D 的性价比 | 外部扫描链路取舍 | 20 件样本 A/B |
| 3DGS 在 Web/iOS 的可行性与性能 | 外部房间扫描增强是否可做 | three.js GaussianSplats3D 真机测试 |
| Meshroom/OpenMVS 等许可（AGPL/GPL）对 SaaS 的影响 | 外部方案法律风险 | 法务确认 |

这些是外部资料与真机验证边界；当前模型链的验证由 `ops test --profile render` 与模型质量门承担。

## 8. 链接清单

### Apple 3D / 扫描 / RealityKit

- WWDC23 «Meet Object Capture for iOS»（iOS 端拍摄+设备端重建+LiDAR 低纹理+限制）：https://developer.apple.com/videos/play/wwdc2023/10191/
- WWDC24 «Discover area mode for Object Capture»（area mode、Quad Mesh、16K、2000 图、机型）：https://developer.apple.com/videos/play/wwdc2024/10107/
- WWDC24 «Optimize your 3D assets for spatial computing»（面数/纹理/坐标/IBL 官方预算）：https://developer.apple.com/videos/play/wwdc2024/10186/
- WWDC26 «Explore advances in RealityKit»（RealityKit 27：3DGS、柔影、lightmap、布料、导航、音频）：https://developer.apple.com/videos/play/wwdc2026/279/
- WWDC26 «Get started with the HTML Model Element»（`<model>`、USDZ、orbit、entityTransform、`rel="ar"`、`usdcrush`/`usdrecord`）：https://developer.apple.com/videos/play/wwdc2026/215/
- Apple AR 工具页（Reality Converter 等）：https://developer.apple.com/augmented-reality/tools/
- Apple Quick Look 图库/AR Quick Look：https://developer.apple.com/quick-look-gallery/

### WebKit / Safari / PWA（一手）

- WebKit: News from WWDC26 — Safari 27 beta（`<model>` 上 iOS/macOS、SW 静态路由、HEIC 上传修复、WebGPU clip distances）：https://webkit.org/blog/17967/news-from-wwdc26-webkit-in-safari-27-beta/
- WebKit: WebKit Features for Safari 27.0：https://webkit.org/blog/18325/webkit-features-for-safari-27-0/
- WebKit: WebKit Features in Safari 26.0（iOS 26；Web App 默认 standalone 等）：https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- WebKit: News from WWDC25 — Safari 26 beta：https://webkit.org/blog/16993/news-from-wwdc25-web-technology-coming-this-fall-in-safari-26-beta/
- WebKit: Web Push for Web Apps on iOS and iPadOS：https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- WebKit: Meet Declarative Web Push：https://webkit.org/blog/16535/meet-declarative-web-push/
- WebKit: Updates to Storage Policy（约 60% 配额、7 天规则）：https://webkit.org/blog/14403/updates-to-storage-policy/
- Apple 文档：Sending web push notifications in web apps and browsers：https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
- caniuse: WebXR Device API（Safari iOS 不支持）：https://caniuse.com/webxr
- 二手汇总（逐条标注 WebKit/MDN 来源，适合快速核对）：https://dev.to/wavx_solutions_1c671328ad/pwas-on-iphone-what-works-and-what-does-not-october-2026-5cgf

### Web 3D / 优化 / 渲染

- three.js 文档（MeshToonMaterial / MeshMatcapMaterial / 阴影 / 后处理）：https://threejs.org/docs/
- three.js 官方示例：SSAO https://threejs.org/examples/#webgl_postprocessing_ssao ；接触阴影 https://threejs.org/examples/#webgl_shadow_contact ；glTF 加载 https://threejs.org/examples/#webgl_loader_gltf
- react-three-fiber：https://github.com/pmndrs/react-three-fiber ；drei（ContactShadows/Environment）：https://github.com/pmndrs/drei
- model-viewer：https://modelviewer.dev/
- glTF-Transform（优化/KTX2/meshopt）：https://gltf-transform.dev/
- meshoptimizer（gltfpack）：https://github.com/zeux/meshoptimizer
- Draco：https://github.com/google/draco

### 摄影测量 / 3DGS

- COLMAP：https://colmap.github.io/
- OpenMVS：https://github.com/cdcseacave/openMVS
- Meshroom/AliceVision：https://alicevision.org/
- gsplat：https://github.com/nerfstudio-project/gsplat ；nerfstudio：https://docs.nerf.studio/
- three.js Gaussian Splatting（社区）：https://github.com/mkkellogg/GaussianSplats3D
- AI 图生 3D：https://www.tripo3d.ai/ 、https://www.meshy.ai/（价格与条款以官网为准）

### 视觉参考

- Polycam：https://poly.cam/ ；IKEA Kreativ：https://www.ikea.com/us/en/home-design/ ；Tiny Glade：https://tinyglade.com/ ；Townscaper：https://townscaper.com/ ；Monument Valley：https://www.monumentvalleygame.com/ ；Sketchfab clay 标签：https://sketchfab.com/tags/clay-render

## 9. 外部事实与当前设计边界

| 主题 | 外部事实 | 当前设计 |
|---|---|---|
| 扫描 | Object Capture 需原生链路与 LiDAR 机型；PWA 无深度/重建能力 | 不采用扫描；模型由 Clay TSX 生成 |
| Web 3D | three.js/R3F 可做完全可控的风格化渲染；`<model>`/model-viewer 是外部查看方案 | three.js/WebGL 2 作为共享渲染底层；内容来自 IR v2 |
| 模型格式 | GLB/USDZ 是外部资产格式，可 meshopt/Draco/KTX2 压缩 | 只有 Clay TSX → IR v2；无外部网格与 WASM |
| AR | Quick Look/USDZ 与 `<model>` 可用于外部 AR 预览 | 不提供 AR 入口 |
| PWA | 安装、Web Push、离线缓存、WebGL2 可用；无后台上传/触觉/WebXR | 采用 PWA 平台能力；具体入口以设计文档为准 |

## 10. 边界与相关文档

- 当前模型链：受限 Clay TSX → IR v2 → `@guiwei/clay-render` → 五视图；不引入 WASM/几何引擎，不接收扫描/GLB/USDZ 输入。语义见[模型系统](../architecture/backend/model-system.md)，格式见[模型格式](../architecture/backend/model-format.md)。
- 当前渲染与验收：[渲染性能](./rendering-performance.md)、[性能观测](./performance-observability.md)、[CI 测试体系](../architecture/operations/ci-test-strategy.md)。
- 扫描与外部重建：[扫描导入研究](./scan-import-apps.md)；这些内容只作为背景，不构成当前产品入口。
