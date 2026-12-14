# Clay 模型生成器实现级设计

本文回答 Clay 模型内容在实现层如何从受限 TSX Source 收敛为 Clay Scene IR v2：语言与沙箱边界、15 类基础形状与节点参数、规范化与哈希、编译器阶段与技术门禁、五视图渲染、视觉自检、revision 写入与内容生命周期，以及工程上明确不做的能力。它位于实现级详细设计层；创作语义的权威在[模型库](../backend/model-library.md)、[模型系统](../backend/model-system.md)与[Clay 配方语言](../backend/clay-recipe-language.md)，格式字段的权威在[模型格式](../backend/model-format.md)，Run 生命周期、工具执行与预算在[模型 Harness](./model-harness.md)，表结构与端点见[数据与接口](./data-and-api.md)。

## 1. 责任边界与模块

本文件约束以下实现：

- `packages/clay-kit`：受限 TSX 可用的组件与纯函数、`RecipeProps`、IR 类型、palette 与参数断言；
- `packages/clay-compiler`：Source 静态检查、沙箱求值、IR v2 规范化、测量、技术门禁、canonical JSON 与哈希；
- `packages/clay-render`：IR 到 Three.js 场景的构建、材质、相机、预设、实例变换与五视图页面运行时；
- `packages/clay-library`：21 个 canonical 配方、系统模型、黄金图与版本清单；
- `apps/renderer`：受控浏览器中的后台五视图渲染与媒体写入；交互式画布与客户端 Worker 也消费同一渲染包；
- 模型域与 `packages/harness` 的执行边界：Run 如何推进、工具如何受控、预算与恢复如何生效，由[模型 Harness](./model-harness.md)定义，本文只在需要处引用。

| 模块 | 实现职责 | 依赖边界 |
|---|---|---|
| `packages/clay-kit` | 组件工厂、`RecipeProps`、IR 类型、palette 与 `shade()`、JSX runtime、参数规范化 | 不依赖 Three.js、DOM、数据库或 Node IO |
| `packages/clay-compiler` | 转译、AST 白名单、沙箱求值、IR 规范化、测量、预算/尺寸门禁、哈希、结构化诊断 | 依赖 Kit 与共享 schema；不依赖渲染器；不解析 cue/类别，不回退运行时 |
| `packages/clay-render` | `buildScene`、几何构造、材质、预设、相机、实例变换、五视图运行时；客户端做 R3F 挂载与全局 Worker 适配，派生图优先在客户端生成 | 依赖 Kit/IR 与 Three.js；不执行 Source；不接受第二套几何/观感实现 |
| `packages/clay-library` | canonical 配方、系统模型、构建器、黄金图与清单 | 使用 Kit 与编译器构建；不向 AI 暴露模板入口 |
| `packages/harness` | Run 状态机、Profile、模型会话、工具注册与执行、预算、检查点与恢复 | 只依赖端口，不理解几何或质量语义 |
| 后端模型域 | 工作内容、revision、预览确认、发布当前指针、质量证据与终止清理 | 不直接调用 Provider，不执行 Source |
| `apps/renderer` | 受控页面内渲染五视图并写回媒体 | 只消费 IR 与实例参数 |

依赖方向固定：Kit 与 IR schema 位于最底层；编译器与渲染只向上依赖 Kit；内容库与模型域通过编译器、渲染与评价端口工作；Harness 不认识几何与渲染类型。任何包都不得复制另一包的规则，也不得引入独立几何内核包。

本文件不定义：Run 状态机、阶段检查点、工具预算与清理事务（见[模型 Harness](./model-harness.md)）；表结构、端点和 DTO（见[数据与接口](./data-and-api.md)）；视觉风格规范（见[Clay 配方语言](../backend/clay-recipe-language.md)）。

## 2. 受限 Clay TSX

### 2.1 入口与参数

每个 Source 是单文件 TSX 模块，只允许一个默认导出的配方函数：

```tsx
export default function recipe(props: RecipeProps) {
  return <Group>...</Group>;
}
```

```ts
interface RecipeProps {
  readonly color: string;                              // #rrggbb
  readonly size: readonly [number, number, number];    // 目标原型包围尺寸，cm
  readonly seed?: number;                              // 确定性种子，可省略
}
```

`color` 在编译期派生 palette 的 primary/secondary/accent 与固定语义色；`size` 是目标原型包围尺寸，不是编译后自动缩放的结果；`seed` 只能派生稳定尺寸、重复数量与装饰变化，不引入随机性。配方必须是纯函数：相同 Source、相同编译输入与相同版本向量必须产生字节级确定的 IR、测量与哈希。

### 2.2 允许的语法子集

- JSX 元素只能是 Clay Kit 导出的组件；组件树表达部件、比例、位置、旋转、缩放与颜色层级。
- 表达式限于字面量、局部变量、局部对象或数组、算术与确定性 `Math` 子集、条件表达式、`map()` 与箭头函数。
- 允许从 `props.*` 派生参数，允许调用 Kit 纯函数（`shade`、`palette`、尺寸辅助函数等）。
- 不允许 `import` 外部模块、`require`、`eval`、`Function`、`Date`、`Math.random`、网络或文件 API、进程与宿主对象、生成器、异步、原型操作、循环引用和无限展开。
- 不允许按物品名称、类别、canonical 模型 id 或 `@clay-meta`/cue 选择几何骨架；头注释即使存在也不参与编译语义。

AST 白名单与沙箱是两道独立防线：转译阶段做语法裁剪与静态检查，沙箱阶段以受限执行环境、超时与内存上限兜底；任一失败都返回结构化问题，不产生可运行 IR。

### 2.3 资源预算

预算常量由共享 schema 统一维护，编译期 fail-closed，实现与测试从同一来源读取：

| 预算 | 作用 |
|---|---|
| Source 字节数 | 阻止超大文本与变相内嵌资源 |
| AST 节点数 | 阻止表达式膨胀与无限展开 |
| 执行时间与内存 | 约束沙箱求值 |
| IR 节点数、部件数与装配深度 | 阻止不可渲染的节点爆炸 |
| IR 序列化字节数 | 控制内容体积 |
| 三角面数 | 控制渲染、测量与评价成本 |

预算数值属于版本化配置，不在代码、文档和测试中各自复制。预算只限制表达规模，不限制部件语义，也不充当质量判定。

### 2.4 形状选择指南

作者可见的形状选择指南由 `clay.docs.read` 的 `components` 段提供；Prompt 只说明判断标准与工作顺序，不复制参数表。选择顺序是**先看一级轮廓，再定参数**：先用最接近目标剪影的基础形状建立主体，再用二级结构补盖缝、口沿、提手与支撑。Box 适合直棱柱、矩形底板与方盒外壳，不是所有目标的默认主体。

| 一级轮廓或用途 | 优先比较的形状 | 说明 |
|---|---|---|
| 口大底小、上宽下窄或旋转对称的容器（花盆、水桶、量杯、灯罩、花瓶） | `Cyl`（`radius` 与 `radiusTop` 不同即圆台）、`Lathe`、`Tube` | 圆台、圆锥与回转剖面都能直接表达；`Tube` 用于空心壁与圈足 |
| 方形/长方形棱台 | `Cyl`（`segments=3/4/6`，`radiusTop` 小于 `radius`） | 低分段 Cyl 是有意的棱柱/棱台表达，不是“圆罐用 4 段”的反例；长宽比用 `rotation`/`scale` 近似 |
| 门挡、坡道、楔子、三角支撑 | `Wedge` | `frontHeight=0` 为三角楔，正数得到单斜面梯形块 |
| 宽刃、刀身、斧刃 | `Wedge` 与 `Plate` | 先比较斜面块与轮廓板，避免用厚 Box 直接当刃 |
| 细颈瓶、花瓶、杯、锅 | `Lathe` | 用剖面点列控制颈、肩、腹的过渡 |
| 提手、圈足、口沿、环状边 | `Torus`、`Tube` | 部分圆环用 `arc`，封闭环用默认 `arc` |
| 直棱柱、矩形底板、方盒外壳 | `Box` | 平表面、倒角与矩形分区是它的强项 |

形状字段的取值、锚点与语义以 [Clay 配方语言](../backend/clay-recipe-language.md) §4 为准；本表只固定选择顺序。

形态判读（由 `props.size` 三轴比例派生）只描述外观与构图参考，不是形状指令；作者仍按目标的一级轮廓选择。形状选择是建议而非门禁：是否成立由编译、五视图与视觉自检判断。现有 15 类基础形状已覆盖上述轮廓，不新增 `Frustum` 等对象专用宏；扩展条件见 §10.2。

## 3. Clay Scene IR v2

### 3.1 顶层结构与通用字段

```ts
interface ClaySceneIR {
  format: 'guiwei.clay.scene';
  version: 2;
  units: 'cm';
  kitVersion: string;
  palette: ClayPalette;
  root: ClayNode;
}
```

- `palette` 含 primary/secondary/accent 与 paper/ink/light/dark/rubber/glow 等固定语义色；
- `root` 是根节点，通常是 `group`；
- 节点公共字段为 `transform`（position/rotation/scale，旋转用弧度）与 `material`（color、roughness、metalness，必要时 opacity/emissive）；
- IR 不包含 Source 文本、表达式、闭包、外部地址或 Three.js 对象；节点只引用自身参数，不建立跨节点引用图；
- 长度单位固定为 cm，坐标系为 Y 轴向上、原点位于模型底部中心、局部 +Z 为正面；颜色为小写 `#rrggbb`；
- 版本向量结构为 `guiwei.clay.version-vector`（`irVersion`、`kitVersion`、`compilerVersion`、`sandboxVersion`、`rendererVersion`、`presetVersion`、`viewSetVersion`），共享 schema 是唯一结构源；
- 运行面只接受 IR v2，当前 Kit 版本为 `clay-kit/3`：`clay-kit/3` 在 IR v2 内新增 `cable`/`strap`/`frame`/`coil` 四类节点；`clay-kit/2` 的 11 类节点内容继续可读/可渲染，但不含新节点。IR v1 已退役：旧数据只允许重新编译，不存在运行期 v1 适配、只读回退或双格式并存路径。
- 编译器不读取 `@clay-meta`、cue、形状类别或 canonical id；Kit 组件语义只从 `@guiwei/clay-kit` 的沙箱运行时产物加载，不存在编译器内嵌回退实现。

### 3.2 节点与参数

节点类型与 15 类基础形状一一对应。字段名、取值范围、默认值与分段上限的唯一机器可读源是 `@guiwei/clay-kit` 类型与共享 IR schema；下表定义语义与实现约束。

| `kind` | 组件 | 字段（默认值 / 范围） | 实现约束 |
|---|---|---|---|
| `group` | Group | `children`、变换 | 唯一允许嵌套子节点的节点；纯变换容器，不产生几何 |
| `box` | Box | `size>0`；`radius`（0.6，按最短边/2.2 钳制）；`chamfer`（0，与 `radius` 互斥，按最短边/4 钳制）；`smoothness` 1–6（3） | `radius=0` 且 `chamfer=0` 为直角盒；`chamfer>0` 为 12 棱直倒角盒；两者同时非零由校验拒绝 |
| `cylinder` | Cyl | `radius`（3）、`radiusTop`（同 `radius`）、`height`（10）、`segments` 3–96（24） | 轴 = 局部 Y；低分段得到棱柱，属于风格化而非降级；顶半径为 0 时为圆锥 |
| `sphere` | Sphere | `radius`（4）、`widthSegments` 3–96（20）、`heightSegments` 2–96（16）、`thetaStart` 0–π（0）、`thetaLength` 0–π（π） | 限定纬度范围得到半球或球缺，`thetaStart+thetaLength≤π`；椭球由 `transform.scale` 表达，不新增节点 |
| `lathe` | Lathe | `points` 2–64 个 `[radius≥0, y]`、`segments` 3–96（28） | 绕局部 Y 轴回转；剖面点为有限数；首尾半径为零时封闭，否则保持开口 |
| `torus` | Torus | `radius`（5）、`tube`（1）、`radialSegments` 3–48（8）、`tubularSegments` 3–128（24）、`arc` 0–2π（2π） | `0 < arc ≤ 2π`；`arc < 2π` 得到圆环弧 |
| `circle` | Circle | `radius`（5）、`innerRadius` 0≤..<`radius`（0）、`segments` 3–96（24） | 局部 XY 平面、法线 +Z、单面；`innerRadius > 0` 时为圆环片；不产生厚度，需要厚度时用 `plate` 或 `tube` |
| `plate` | Plate | `points` 3–64 点、`holes` 0–8 个各 3–64 点、`thickness`（0.6，>0） | 在局部 XY 平面三角化后沿 +Z 居中成体；外轮廓简单闭合且不自交、不连续共线；孔洞位于外轮廓内且互不相交/嵌套 |
| `wedge` | Wedge | `size=[width,depth]`（必填 >0）、`height`（5）、`frontHeight` 0≤..<`height`（0） | 底面在局部 XZ 平面居中，-Z 为高侧；`frontHeight=0` 为三角楔，>0 为单斜面梯形块 |
| `capsule` | Capsule | `radius`（1.5）、`length`（4，≥0）、`radialSegments` 3–96（24）、`capSegments` 2–32（8） | 轴 = 局部 Y；两端为半球；`length=0` 退化为球 |
| `tube` | Tube | `outerRadius`（3）、`innerRadius`（2）、`height`（10）、`segments` 3–96（24） | `0 < innerRadius < outerRadius`；内外半径差即壁厚；带上下环形端面 |
| `cable` | Cable | `points` 2–32 个 `[x,y,z]`、`radius`（必填 >0）、`cap`（`flat`）、`radialSegments` 3–24（12）、`capSegments` 2–8（4） | 折线中心线 + 圆截面管；平行传输帧构造环，相邻环 `2×radialSegments` 三角形；`flat` 端帽每端 `radialSegments` 三角形，`round` 为半球，`none` 开口；路径连续且无重复点/零长度段 |
| `strap` | Strap | `points` 2–32 个 `[x,y,z]`、`width`/`thickness` >0、`up`（`[0,1,0]`）、`cap`（`flat`） | 折线中心线 + 矩形截面带；切线与 `up` 构造宽度/厚度轴，每段 8 三角形，`flat` 端帽每端 2 三角形；`up` 不得为零或与任一段切线平行 |
| `frame` | Frame | `width`/`height` >0、`cornerRadius`（必填，0≤..≤`min(width,height)/2`）、`rimWidth`（>0 且 <`min/2`）、`depth` >0、`cornerSegments` 2–16（6） | 局部 XY 平面圆角矩形闭合框，沿 Z 居中；外轮廓与内缩 `rimWidth` 的内轮廓等点数，形成真实开口；轮廓点数 `8×cornerSegments`，三角形数 `8×N` |
| `coil` | Coil | `radius`/`wireRadius` >0、`turns`（>0 且 ≤20）、`pitch` >0、`segmentsPerTurn` 4–64（16）、`radialSegments` 3–24（12）、`cap`、`capSegments`、`handedness`（`right`） | 沿 Y 轴螺旋中心线（点数 `ceil(turns×segmentsPerTurn)+1`，≤512）复用圆管构造；总高 `turns×pitch` 居中；`left` 镜像旋向，不改变点数 |

Plate 的三角化在 `@guiwei/clay-render` 内用纯 TypeScript 实现（确定性 ear-clipping 与孔洞可见桥接，三角形数固定为 `V+2H−2` 的上盖口径）；Wedge、Capsule、Tube 与倒角盒同样由包内纯 TS 构造器直接生成。所有产生几何的节点共享材质字段，全部节点共享局部变换；不允许对象专用字段或隐藏语义。字段名、取值范围、默认值与三角面公式的唯一机器可读源仍是 Kit 类型/校验与共享 IR schema。

### 3.3 规范化、量化与哈希

- 所有数字必须有限；参数按 IR 版本固定精度量化（当前为 4 位小数），负尺寸、`NaN`、无穷、非法颜色、未知字段和循环引用使编译失败。
- 节点键顺序、数组顺序、对象键排序与数字格式固定，产出 canonical JSON；palette 与节点参数使用同一排序规则。
- `sourceHash = sha256(规范化 Source 文本)`；`irHash = sha256(canonical IR)`；IR 内嵌 `format`、`version` 与 `kitVersion`，因此 IR/Kit 版本变化必然改变 IR 身份；版本向量结构单独定义并用于编译、渲染与评价缓存键。工作区、检查点与 revision 保存同一规范化文本与哈希，提交、编译与恢复不各自定义 Source 身份口径。
- revision 身份是 `(model_id, content_digest)`；`content_digest` 覆盖 Source 摘要、IR 摘要、资产集合、版本向量与 RuntimeProfile，内容摘要作为去重键，质量证据按 revision 引用，不另建内容格式。
- 相同 Source、相同编译输入与相同版本向量必须得到相同 IR、相同测量与相同哈希。
- 量化规则属于 IR 版本语义；改变精度或序列化规则必须提升 IR 版本并重建基线。

## 4. 编译管线与校验

### 4.1 阶段

```text
输入字节与编码检查
→ 转译 TSX 为受限 JS
→ AST 白名单与静态检查
→ 沙箱求值（超时、内存、无宿主能力）
→ Kit 节点规范化为 IR v2
→ IR schema 校验与规范化
→ canonical JSON、sourceHash、irHash
→ 包围盒测量与统计
→ 三轴尺寸门禁与资源门禁
→ 成功返回 IR + 测量 + 版本向量；失败返回结构化问题
```

实现上，一次 `clay.compile` 工具调用执行上述完整管线；Run 的 `validating` 阶段覆盖输入、转译、AST 与沙箱前置检查，`compiling` 阶段覆盖 IR、测量与门禁。问题对象的 `stage` 记录失败发生的位置，阶段名不改变这条单次执行语义。

### 4.2 校验类别

| 类别 | 内容 | 失败结果 |
|---|---|---|
| 输入 | 字节数、编码、模块入口与默认导出 | 结构化问题，不进入求值 |
| 语法与白名单 | JSX 组件来源、表达式白名单、禁用 API、外部导入 | 结构化问题，不产生 IR |
| 沙箱 | 执行超时、内存上限、宿主能力不可见、异常输出 | 结构化问题，失败即失败 |
| 数值与参数 | 有限数、范围、分段、颜色、轮廓闭合与孔洞关系 | 结构化问题，不做猜测性修正 |
| IR | schema 校验、未知字段/版本、canonical 序列化 | 结构化问题，不返回可运行 IR |
| 尺寸 | 三轴包围盒与 `props.size` 的逐轴偏差（绝对 + 相对容差） | 结构化问题，不自动缩放 |
| 资源 | IR 节点数、装配深度、部件数、序列化字节、三角面数、求值时间与内存 | 结构化问题，不通过降几何细节绕过 |

编译器不读取物品名称、类别或 canonical id 来选择骨架，不设置“必须命中固定 cue”“必须有多少个部件”“必须有正面记号”等语义门禁。资源预算只限制表达规模；质量判断交给视觉自检与预览确认，不进入编译器。

### 4.3 尺寸契约

`props.size` 是目标原型包围尺寸。编译器测量实际包围盒后按三个轴独立检查：

```text
delta = abs(actualAxis - targetAxis)
axisTolerance = absoluteToleranceCm + relativeTolerance * targetAxis
通过条件：delta <= axisTolerance
```

绝对容差与相对容差是版本化代码常量，由 canonical 与开放物品校准后固定；本文不预设数值。一个轴通过不掩盖另一个轴的偏差；尺寸失败只返回问题，不自动整体缩放，也不在渲染期用实例拉伸掩盖。

### 4.4 结构化问题

```ts
interface ClayIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;          // 稳定 CLAY_* 码
  path: string;          // Source `L<line>:C<col>`、IR `root.children[0].size` 或门禁路径
  message: string;
  hint?: string;         // 可执行修复建议
  meta?: Record<string, string | number | boolean>; // 计数/阈值/轴等机器可读上下文
}
```

问题列表有界、按根因聚合、按路径稳定排序；同一 code+path 不重复展开。`ok=false` 时 `CompileResult.stage` 指出首个失败阶段，且不得返回可用于确认的 IR。AI 只能依据 Source 路径修正完整 Source，不能提交 IR 补丁、几何补丁或表达式片段。

## 5. 渲染实现

### 5.1 场景构建

- `@guiwei/clay-render` 从 IR 直接构造 Three.js 几何、材质、灯光与场景，不读取 Source，不做布尔、扫掠、放样、壳体或外部网格。
- Web 客户端只保留 R3F 挂载/交互/画布生命周期与全局 Worker 适配；几何、材质、灯光、相机与预设全部消费共享包，不复制第二套实现。派生五视图在客户端优先灰度打开且客户端可用时由全局 Worker 生成，否则由服务端 renderer 生成；两者消费同一共享实现。
- 15 类节点由参数直接生成；Plate/Wedge/Capsule/Tube 与 kit 3 的 Cable/Strap/Frame/Coil 由包内纯 TS 构造器生成，不依赖浏览器扩展能力或第三方几何库。
- 渲染是 IR 到画面的确定性函数：相同 IR、实例参数、版本向量与取景条件必须得到相同几何、法线、包围信息与实例变换。
- 渲染失败、节点无法构造或参数退化时显式失败；不补部件、不改拓扑，也不按平台减少分段。
- 图像身份包含视图、尺寸、编码格式、内容哈希、渲染耗时、预设/视图集/渲染构建版本与平台；客户端与后台共用同一身份结构。

### 5.2 实例变换

对外只暴露主色、展示尺寸和朝向三类实例参数；部件比例、重复数量与目标尺寸属于 Source 的创作内容，不形成用户编辑面板。

设原型包围尺寸为 `B`，物品展示尺寸为 `D`，轴向比例 `S = (Dw/Bw, Dh/Bh, Dd/Bd)`。变换顺序固定为：

```text
原型底部中心归一 → 按局部三轴应用 S → 应用朝向 → 转为共享场景单位 → 放置到场景位置
```

真实尺寸、原型尺寸与展示尺寸分别保存：真实尺寸属于物品业务数据；原型尺寸来自 revision 测量；展示尺寸属于物品实例。三轴比例超出经校准的质量规则时返回诊断并要求修正内容，不在渲染期压扁或拉长；相机适配与展示缩放不得相乘形成隐式重复缩放。长度必须有限且为正，退化轴不能用除零或随意补值掩盖。

### 5.3 五视图与相机

正式预览与视觉自检固定生成五视图：

```text
hero + front + right + back + left
```

| 视图 | 预设 | 用途 |
|---|---|---|
| `hero` | hero：暖背景、不透明 | 详情、预览、卡片主图；列表缩略图由 hero 派生，不是独立视图 |
| `front/right/back/left` | technical：透明背景、固定 yaw/elevation、统一灯光 | 结构检查与视觉自检 |

- 相机按实例包围盒确定性取景；hero 与 technical 使用同一几何与材质，只改变相机、背景与观察光照，不构造“评价专用”的另一份模型。
- 发现顶部开口、底部结构、孔洞或局部遮挡疑点时，可追加 `top`、`bottom` 或按结构部位定位的局部视图；追加视图不改变正式五视图集合。
- 后台渲染服务在受控浏览器页面中注入共享页面运行时，按请求绘制五视图；输出经抗锯齿、统一编码、尺寸与体积校验后写入媒体。客户端优先路径由应用壳层的全局 Worker 生成同一身份的五视图，服务端 renderer 在无客户端、超时或失败时回退；两条路径消费同一 IR 与共享实现。
- 渲染失败、视图缺失、包围盒无法取景或图像不可读都阻止质量门通过，不伪造图像。
- 图像规格（边长、采样、编码、画质参数、缩略图体积上限）由共享渲染配置单一提供，文档不另立数值。
- 五视图在客户端优先灰度打开且客户端完成时采用客户端图，否则采用服务端 renderer 图；重渲只替换派生资产，不改变 revision 的内容身份。协议与回退见[客户端优先渲染](./client-rendering.md)。

### 5.4 材质与颜色

- 物品主色是实例参数：渲染期重映射 palette 的 primary/secondary/accent，保留 paper/ink/rubber/glow 等固定语义色；改色不重新执行 Source。
- 实例主色覆盖只接受 `#RRGGBB`；颜色名、CSS 函数等非 hex 值在调用方用共享纯函数 `@guiwei/shared` 的 `normalizeItemColor` 解析，渲染层不内置颜色名表。渲染层收到非法覆盖时忽略该覆盖、保留 IR 原 palette 且不抛错；IR 自身颜色非法时保持原值，由 IR 校验显式报告。
- 材质以哑光、统一明暗层级和简洁细节为目标；roughness、metalness、opacity 与 emissive 来自共享预设，只有功能灯允许自发光。
- 同一 revision 在不同实例颜色下共享几何缓存，但不共享图片缓存；材质、灯光、色彩管理、阴影与法线由共享预设定义，各端不得自行调整观感。

### 5.5 图像身份

每张图携带内容身份（`sourceHash`/`irHash`/revision）、实例参数（主色、展示尺寸、朝向）、视图、预设、渲染构建版本、平台与编码器版本。客户端与后台消费同一实现与同一 IR；凭据不匹配、文件损坏或版本不兼容的图片不得复用。

## 6. 评价

### 6.1 输入与隔离

一次正式视觉自检绑定：目标快照（物品名称、用户显式文字要求、允许简化范围）、实际参考图片的受保护媒体引用、当前 Source/IR 身份与测量统计、正式五视图与按需追加视图、21 个 canonical 模型的共同风格统计摘要、评价规则版本与模型调用版本。参考图片字节必须真正进入多模态调用，不能只传数量。评价 Prompt 版本为 `clay-evaluate/9`，规则版本为 `clay-rubric/6`，输出 schema 版本为 `clay-evaluation-output/4`；评价证据同时记录图片的渲染来源与共享渲染版本。

评价上下文与创作会话隔离：评价不看作者的推理、自评分或“已满足要求”的声明，只根据目标、图片、测量与版本化规则形成结论。响应必须通过固定结构 schema 校验；维度缺失或多余、缺 `correct`/`wrong` 数组、非法 `severity`、`critical` 缺 `kind`、模型输出 `score`/`decision`，或图像未成功读取，均视为评价不可用。

### 6.2 九维维度

| 维度 | 关注点 | 失败示例 |
|---|---|---|
| `signature` | 200px 剪影下决定身份的特征，以及与最像邻居的结构差别 | 目标是订书机，结果只是普通盒子 |
| `coreParams` | 形状关键参数（长宽高、直径、线径、厚度、弯曲半径、角度、圈数、螺距、开口等）是否符合真实物品与目标 | 杯身直径/高度与目标明显不符 |
| `structure` | 真实部件、连接、开口/内腔/分层是否存在且正确 | 吹风机没有手柄，剪刀缺少指孔 |
| `pose` | 主轴向、放置方式与识别面朝向 | 本应直立的水杯被平放或侧翻 |
| `proportion` | 主体三轴与特征件的相对比例 | 主体过长、手柄过大、整体失真 |
| `viewConsistency` | 五视图的部件数量、位置、朝向、颜色一致 | 正面有孔、背面消失、左右结构跳变 |
| `style` | 哑光、低饱和、圆润、明暗层次与主色主导 | 写实贴图、过度装饰、镜面材质、主色不符 |
| `readability` | hero 下主体完整入画、构图可读，无裁切、严重遮挡或悬空 | 关键部件被遮挡、模型悬空或出画 |
| `requirements` | 用户显式文字要求与主色逐条满足 | 要求带提手但缺失，或颜色不符合明确要求 |

模型只输出 `dimensions`、`notes` 与 `suggestions`：九个维度必须完整，每维含 `context`、`correct` 与 `wrong`；`wrong` 必带 `severity`（`critical`/`major`/`moderate`/`minor`）、`conclusion` 与 `evidence`，`critical` 必须带 `kind`（`target_identity_lost`/`explicit_requirement_violated`/`geometry_invalid`）。模型不输出 `score`、`decision`、`criticalDefects`、`issues`、单项分数或修复配方；服务端按各维 `wrong` 的 major/moderate/minor 与维度权重计算唯一 `score`，并由 `critical`、硬维度 `major` 与阈值推导 `decision`。每个问题必须可定位到视图、尺寸轴、IR 节点或结构部位；只有服务端汇总分而无可定位问题不构成有效证据。

### 6.3 结论与阻断

| 结论 | 含义 | 后续 |
|---|---|---|
| 通过 | 无 `critical`；signature/coreParams/structure/requirements 无 `major`；服务端唯一 `score` 达到阈值 | 允许进入 `drafting`，随后等待预览确认或管理员审核 |
| 不通过 | `critical` 导致拒绝，或硬维度 `major`/服务端总分低于阈值 | 阻断 `drafting`；Harness 在预算内组织自动修正，需要用户补充目标或明确要求时保留为待修改 |
| 不可用 | 评价服务、图片、规则或输出结构缺失 | 标记检查未完成；不得绕过，不得确认 |

关键缺陷硬阻断：违反用户显式文字要求、破坏必要几何有效性、或省略结构后已无法辨认目标物品类型。任一 `critical` 直接 `rejected`；signature/coreParams/structure/requirements 任一 `major` 直接 `changes_requested`；其余由服务端唯一 `score` 与阈值决定 `approved`/`changes_requested`。阈值、权重与关键缺陷定义是版本化代码常量，Run 记录规则版本；管理端不能在线改写，服务端汇总分不能抵消 `critical` 或硬维度 `major`。评价通过只代表内容可以进入预览确认，不自动放行、不自动绑定或发布。

### 6.4 不可用与检查重试

评价不可用不是“通过”，也不等于该 Run 已失败。此时保留当前工作内容与已通过的技术阶段，Run 停在检查未完成；用户在同一 Run 发起检查重试时，只重新执行评价，复用已通过的 Source、IR 与五视图，不重新创作。重试成功后产生新的评价证据身份，旧失败结果不能改写成通过。检查完成前不能确认，也不能以技术门禁通过代替视觉自检。

### 6.5 证据身份

评价证据与内容 revision、目标快照、五视图图片身份、测量统计、评价规则版本、模型与调用版本绑定。证据随 revision 保留，供预览与回归使用；图片或规则身份不匹配的评价结论不能复用到新内容。运行面必须能回答“这次结论依据的是哪一版规则和哪一批图片”。

## 7. revision 与内容生命周期

- 模型身份保存名称、别名、分类、默认颜色与默认尺寸；内容以不可变 revision 登记，以 `(model_id, content_digest)` 标识，不使用环境内序号。
- revision 记录 Source 与 `sourceHash`、IR 与 `irHash`、版本向量、原型测量与统计、质量证据引用与评价规则版本；内容列只 INSERT，不更新。
- 相同规范化内容按 `content_digest` 去重，返回既有 revision；修改产生新 revision；不提供用户可见的 revision 历史选择器或回滚入口。
- `drafting` 只写入通过技术门禁与视觉自检的候选 revision；写入不等于被使用、绑定或发布。内容行与预览资产齐备后转为可用；质量证据独立挂接，不由内容状态表达。
- 家庭模型的成员确认时，模型库与物品域在单个事务内校验候选 revision 可用、质量证据与预览内容身份一致，再把 revision 置为 approved、设为 `Model.current_revision`，并写入物品绑定与实例参数；任一写入失败整体回滚，物品继续使用原 revision。系统模型的审核与发布由管理员执行，发布不能替代确认。
- 已绑定或被证据引用的 revision 不可删除；失去全部业务引用后进入回收。工作内容随 Run 终止清理，不进入长期内容；终止与清理的职责划分见[模型 Harness](./model-harness.md)。
- 21 个 canonical 模型以 IR v2 重新编译、测量与出五视图；v1 模型数据不迁移、不转换，运行面不保留 v1 适配、只读回退或双格式并存路径。

revision 的逐字段约束、预览确认事务与发布见[数据与接口](./data-and-api.md)、[模型库](../backend/model-library.md)与[模型管理](../backend/model-management.md)。

## 8. 版本、缓存与派生身份

| 缓存 | 键 | 失效条件 |
|---|---|---|
| 编译缓存 | 规范化 Source + 编译输入 + Kit/编译器/沙箱版本 | 任一身份项变化 |
| IR/几何缓存 | `irHash` + IR/渲染实现/Three.js 版本 | 任一身份项变化 |
| 实例呈现 | revision + 展示尺寸 + 主色 + 朝向 | 实例参数或版本变化 |
| 图片派生 | 实例身份 + 视图 + 预设 + 画质 + 渲染构建/平台 | 任一身份项变化 |
| 评价证据 | revision + 目标快照 + 图片身份 + 规则/调用版本 | 任一身份项变化 |

版本向量至少包含 IR 版本、Kit 语义版本、编译器版本、沙箱版本与渲染实现/视图集版本。缓存命中不能绕过技术门禁；版本不兼容的内容显式报错，不回退旧格式、旧图片或旧评价。缓存清理按业务引用与版本向量执行，不按文件名猜测身份。

## 9. 测试与回归

| 层 | 覆盖 |
|---|---|
| Kit | 15 类组件参数、边界值、非法值、默认值、确定性输出 |
| 编译器 | AST 白名单、沙箱逃逸、超时与内存、节点/部件/三角面/AST/时间预算、canonical JSON、哈希、三轴尺寸门禁与诊断定位；无 cue/类别/模板路径 |
| 渲染 | 五视图完整性、相机/材质/几何同源、确定性、实例变换、图像身份（尺寸/格式/sha/耗时）与凭据校验、无静默画质降级；客户端不再有第二套渲染实现 |
| 内容库 | 21 个 canonical 的编译、测量、五视图与清单一致性；版本变化后的黄金图回归 |
| 集成 | 生成、修正、检查未完成重试、预览确认、发布当前指针与绑定；失败与取消后原绑定不变 |
| 开放质量 | 50 件常见家庭物品人工盲评，至少 40 件（80%）能认出目标类型；失败类型按辨识、结构、比例、风格、视图归类 |

编译与渲染回归使用 `ops test --profile render`，端到端使用 `ops test --profile e2e`；不接受独立脚本或包级测试命令作为公开入口。开放质量盲评是人工口径，不进入自动门禁，也不作为自动放行依据。

## 10. 开发边界与扩展

### 10.1 明确不做

- 不引入独立几何引擎、第三方几何库或 CSG 运算；不做布尔、扫掠、放样、壳体、自由曲面、NURBS、螺纹、褶皱织物、文字贴图、复杂有机体与外部网格。
- 不引入 WASM 几何运算、几何压缩或外部网格管线；所有几何由基础形状参数与包内纯 TS 构造器生成。
- 不做冻结评测集，也不以其统计结果自动放行；评价不可用即检查未完成，通过也不自动确认。
- 不做类别路由、对象专用组件、模板骨架、旧配方回退、占位模型或按名称匹配 canonical id。
- 不提供客户端执行 Source、手工编辑 Source/IR/几何、IR 补丁或渲染缓存写入入口。
- 不在预览确认前改变物品绑定；确认与发布当前指针由模型库执行；不让 AI 执行确认、绑定或发布。

### 10.2 扩展方式

- **新增基础形状**：Kit 组件与参数校验、IR v2 节点与规范化、编译器白名单与预算、渲染几何与五视图支持、单测与回归、格式与语言文档六项同时具备，一次只新增一个；新增前先用现有 15 类形状的组合与近似证明不足。
- **IR 版本演进**：字段或节点语义的不兼容变化提升 `version`，提供重建方案；运行面只认当前版本，不做多版本运行兼容。
- **渲染与评价规则演进**：渲染实现、视图集、评价维度、阈值与关键缺陷定义均版本化；变更需更新回归基线与匹配的派生缓存。
- **内容库演进**：canonical 配方只用于校准与回归，不作为 AI 模板；新增样例不改变开放生成的格式与形状库。

## 11. 相关文档

- 语义权威：[模型系统](../backend/model-system.md) · [Clay 配方语言](../backend/clay-recipe-language.md) · [模型格式](../backend/model-format.md)
- 生成、渲染、评价与管理：[模型生成](../backend/model-generation.md) · [模型渲染](../backend/model-rendering.md) · [模型评价](../backend/model-evaluation.md) · [模型库](../backend/model-library.md) · [模型管理](../backend/model-management.md)
- 执行与工具：[模型 Harness](./model-harness.md) · [AI Harness](../backend/ai-harness.md) · [AI 结果契约](./ai-results-contract.md)
- 派生图生成拓扑：[客户端优先渲染](./client-rendering.md)
- 模块职责与入口：[模型与 AI](./model-and-ai.md)
- 数据与接口：[数据与接口](./data-and-api.md) · [后端实现级设计](./backend.md)
