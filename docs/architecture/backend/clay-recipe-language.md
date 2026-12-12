# Clay 配方语言与基础形状库

本文回答 AI 与工程配方使用什么语言表达模型、语言允许与禁止哪些构造、15 类基础形状各自承担什么形态，以及新增形状的完整准入流程。它位于模型系统的语言层，是创作语义的权威；序列化与 IR 结构见[模型格式](./model-format.md)，内容库配方的治理见[参数化 Clay 配方](./parametric-clay-recipes.md)。

## 1. 边界与不变式

Clay 配方语言是全系统唯一的三维创作媒介。它是一套受限 TSX：用声明式组件树描述部件、比例、位置、旋转、缩放、颜色层级与确定性重复，由服务端编译器求值成 IR，运行端不执行配方代码。

- 语言只由 Clay Kit 定义的组件与纯函数构成，没有对象专用组件（如“吹风机”“订书机”“螺丝刀”组件）。
- 语言能力集合固定且由工程维护；AI 不能在运行时新增组件、操作或内核能力。
- 形态表达只依靠基础形状、参数、组合与近似；不提供几何引擎、布尔、扫掠、放样、壳体或自由曲面运算。
- 配方是纯函数：相同输入（主色、目标尺寸、种子）必须产生相同组件树；禁止随机数、时间、网络、文件与环境依赖。
- 配方不读取 21 个 canonical 模型的源码来选择模板；风格通过通用语言、组件文档与统计摘要传承。

## 2. 入口与参数

每个配方模块必须且只能有一个默认导出函数：

```tsx
export default function recipe(props: RecipeProps) {
  return <Group>...</Group>;
}
```

`RecipeProps` 是编译期注入的三类参数：

| 参数 | 含义 | 约束 |
|---|---|---|
| `color` | 物品主色 | `#rrggbb`；通过 `shade()` 与 `palette()` 派生明暗与语义色 |
| `size` | 目标原型包围尺寸 | 厘米三轴尺寸；主要部件比例必须从它派生 |
| `seed` | 确定性种子 | 可选；只允许派生稳定尺寸、重复数量与装饰变化 |

种子不引入随机性：同一物品同一 seed 的每次编译结果完全一致；seed 也不能用来规避尺寸或结构门禁。

AI 创作调用 `clay.compile` 时必须显式传入目标的 `size` 与 `color`（以及需要时 `seed`）；省略会让端口按默认尺寸与默认颜色求值，得到的包围盒与主色都不对应目标。配方源码本身不写死颜色，展示朝向与展示尺寸仍是运行期实例参数。

## 3. 允许的语言子集

允许：

- Clay Kit 组件与纯函数调用；
- 局部常量、局部对象、局部数组与简单 `map()` 驱动的确定性重复；
- 条件表达式与确定性数学（算术、`Math` 的纯函数子集）；
- 从 `props.color`、`props.size`、`props.seed` 派生的比例、位置、颜色和数量；
- 组件嵌套与变换组合。

禁止：

- 网络请求、文件与环境访问、动态 `import`/`eval`/`Function`；
- 随机数、当前时间、`Date`、`Math.random`；
- 宿主对象、DOM、Three.js 对象、外部资源与任意网格数据；
- 循环引用、无限循环、超过资源预算的展开；
- 按物品名称或类别选择几何骨架。

编译器在 AST 层执行白名单，在沙箱中执行求值，并在资源预算层兜底；三者缺一不可。

## 4. 基础形状库

15 类基础形状是语言的全部几何原语。组件只从 `@guiwei/clay-kit` 导入（`Group`、`Box`、`Cyl`、`Sphere`、`Lathe`、`Torus`、`Circle`、`Plate`、`Wedge`、`Capsule`、`Tube`、`Cable`、`Strap`、`Frame`、`Coil`），不得从其他模块引入几何实现；`Cable`/`Strap`/`Frame`/`Coil` 属于 `clay-kit/3`，`clay-kit/2` 内容不含这四类节点。

| 组件 | 语义 | 关键参数 | 典型用途 |
|---|---|---|---|
| `Group` | 组合与局部变换容器 | `children`、位置/旋转/缩放 | 装配层级、对称件、整体朝向 |
| `Box` | 圆角盒与倒角盒 | `size`、`radius`、`chamfer`、`smoothness` | 柜体、箱体、书本、外壳、面板 |
| `Cyl` | 圆柱与圆台 | `radius`、`radiusTop`、`height`、`segments` | 瓶罐、把手、杆件、桶身；低分段得三棱/六棱柱 |
| `Sphere` | 球、半球与球缺 | `radius`、`widthSegments`/`heightSegments`、`thetaStart`/`thetaLength`、缩放 | 球体、圆顶、半球罩、碗底、椭球体 |
| `Lathe` | 回转体 | `points`（`[radius, y]` 点列）、`segments` | 花瓶、杯子、锅、灯罩等绕轴旋转的容器与外壳 |
| `Torus` | 圆环与圆环弧 | `radius`、`tube`、`radialSegments`/`tubularSegments`、`arc` | 提手、胶带、环状边、O 形圈、部分圆弧 |
| `Circle` | 圆片与圆环片 | `radius`、`segments`、`innerRadius` | 镜片、表盘、贴片、垫圈、正面记号 |
| `Plate` | 轮廓板与带孔板 | `points`、`holes`、`thickness` | 板件、支架、叶片、带孔与带缺口的薄片 |
| `Wedge` | 楔形/斜面块 | `size`、`height`、`frontHeight` | 斜面、坡口、斜切件、三角支撑 |
| `Capsule` | 胶囊体 | `radius`、`length`、`radialSegments`/`capSegments` | 圆头杆件、手柄、药盒、胶囊形外壳 |
| `Tube` | 空心管 | `outerRadius`、`innerRadius`、`height`、`segments` | 管件、套筒、垫圈筒、开口容器壁 |
| `Cable` | 折线圆管 | `points`、`radius`、`cap`、`radialSegments`/`capSegments` | 数据线、充电线、软管、圆提手、灯杆 |
| `Strap` | 折线矩形截面带 | `points`、`width`、`thickness`、`up`、`cap` | 包带、表带、腰带、扁提手 |
| `Frame` | 圆角矩形开口框 | `width`、`height`、`cornerRadius`、`rimWidth`、`depth`、`cornerSegments` | 眼镜框、包口、矩形提手环 |
| `Coil` | 螺旋圆管 | `radius`、`wireRadius`、`turns`、`pitch`、`segmentsPerTurn`/`radialSegments`、`cap`、`handedness` | 盘绕线缆、弹簧、软管 |

### 4.1 参数语义与边界

字段名、取值范围、默认值与三角面公式的唯一机器可读源是 `@guiwei/clay-kit` 类型/组件校验与 `packages/shared` 的 IR schema；下表只固定语义，不另立数值表。

| 形状 | 局部锚点与朝向 | 关键约束 |
|---|---|---|
| `Group` | 纯变换容器，不产生几何 | `children` 至少 1 个；唯一允许嵌套子节点的节点 |
| `Box` | 三轴对称居中 | `size` 三边 >0；`radius` 默认 0.6 并按最短边/2.2 钳制，`radius=0` 为直角盒；`chamfer` 默认 0、与 `radius` 互斥、按最短边/4 钳制；`smoothness` 1–6 |
| `Cyl` | 轴 = 局部 Y，几何中心在原点 | `radius`/`radiusTop` ≥0（顶半径为 0 得圆锥），`height` >0，`segments` 3–96 |
| `Sphere` | 球心在原点；椭球用 `transform.scale` | `radius` >0；`thetaStart` 0–π、`thetaLength` 0–π 且二者之和 ≤π；不新增椭球节点 |
| `Lathe` | 剖面绕局部 Y 轴回转，y 为局部坐标、不自动居中 | `points` 2–64 个有限 `[radius≥0, y]`；首尾半径为零才封闭；`segments` 3–96 |
| `Torus` | 位于局部 XY 平面，孔轴 = 局部 Z | `radius`、`tube` >0；`arc` 0–2π，小于 2π 得圆环弧；`radialSegments` 3–48、`tubularSegments` 3–128 |
| `Circle` | 局部 XY 平面，法线 +Z，单面 | `radius` >0；`innerRadius` 0 到小于 `radius`，大于 0 得圆环片；`segments` 3–96 |
| `Plate` | 轮廓位于局部 XY 平面，厚度沿 Z 居中 | 外轮廓 3–64 点、简单闭合（不重复首点、不自交、不连续共线）；孔洞 0–8 个、各 3–64 点、完全位于外轮廓内且互不相交/嵌套；`thickness` >0 |
| `Wedge` | 底面在局部 XZ 平面居中，-Z 为高侧、+Z 为低侧 | `size=[width,depth]` 均 >0；`height` >0；`frontHeight` 0 到小于 `height`（0 为三角楔） |
| `Capsule` | 轴 = 局部 Y，中心在原点，两端半球 | `radius` >0；圆柱段 `length` ≥0（0 退化为球）；`radialSegments` 3–96、`capSegments` 2–32 |
| `Tube` | 轴 = 局部 Y，中心在原点，带环形端面 | `0 < innerRadius < outerRadius`，`height` >0；`segments` 3–96；壁厚 = 外半径 − 内半径 |
| `Cable` | 折线中心线 + 圆截面管，端帽沿路径切线 | `points` 2–32 个有限点、连续且无重复点/零长度段；`radius` >0；`cap` `flat`/`round`/`none`；`radialSegments` 3–24、`capSegments` 2–8（仅 `round`） |
| `Strap` | 折线中心线 + 矩形截面带，宽度轴由 `up` 构造 | `points` 同 Cable；`width`、`thickness` >0；`up` 非零且不与任意段切线平行；`cap` `flat`/`none` |
| `Frame` | 局部 XY 平面的圆角矩形闭合框，沿 Z 居中 | `width`、`height` >0；`0 ≤ cornerRadius ≤ min(width,height)/2`；`0 < rimWidth < min(width,height)/2`；`depth` >0；`cornerSegments` 2–16；必须形成真实开口，不能实心 |
| `Coil` | 沿 Y 轴的螺旋中心线 + 圆截面管，总高 `turns×pitch` 居中 | `radius`、`wireRadius` >0；`turns` >0 且 ≤20；`pitch` >0；`segmentsPerTurn` 4–64；`radialSegments` 3–24；中心线总点数 ≤512；`handedness` `right`/`left` |

`props.size` 决定主要尺寸，局部厚度、间隙与五金尺度可使用绝对厘米值。低分段圆柱与低分段回转体是有意的风格化手段，不属于降级。所有形状共享 `position`/`rotation`/`rotationDeg`/`scale` 与材质参数；非法数值、退化轮廓与未知字段 fail-closed，不做猜测性修正。

## 5. 组合、材质与颜色

- 组合优先于新增操作：多个基础形状通过 `Group` 嵌套、变换和比例关系表达结构；对称件用变换与 `map()` 确定性重复，不引入“镜像/阵列节点”。
- 颜色只能用 `props.color`、`shade()`、`palette()` 派生；`shade()` 生成同色明暗层级，`palette()` 提供纸张、墨水、橡胶、功能灯等固定语义色。
- 材质保持 Clay 风格：无贴图、粗糙哑光、低金属度；自发光只用于功能灯等少量辨识部件。
- 风格是微缩玩具模型式的克制写实：克制针对材质与表面，不针对结构；识别特征可小幅夸张（约 10–20%），但主体三轴轴比不改。
- 部件结构应简洁可辨：主体、必要配件与辨识特征优先，装饰细节不能掩盖目标类型。

## 6. 坐标、尺寸与比例

- 坐标固定为 cm、Y 轴向上、原点在模型底部中心、+Z 为正面。
- `props.size` 是目标原型包围尺寸；主体尺寸和主要部件比例必须从它派生，使同一物品在不同展示尺寸下比例一致。
- 编译器测量实际包围盒，并按三个轴分别检查与目标的偏差；偏差容差是版本化代码常量，不通过全局缩放掩盖比例错误。
- 配方内部的局部厚度、间隙、管径等小尺度可使用绝对厘米值，但累计尺寸仍须落在目标包围盒容差内。
- 薄片/薄册类配方需在目标的直立与平放尺寸下同时成立：最短轴为 Y 时按「平放薄件」解释（Y 是厚度轴、封面/徽记/页口等识别结构布置在 +Y 顶面或侧面），Y 为高度时按「直立件」解释（识别记号在 +Z 正面）。该判断只依赖 `props.size` 三轴比例，是配方的确定性派生；展示朝向、展示尺寸与颜色仍是运行期实例参数，不写死为某个实例的朝向。

## 7. 新增形状准入

新增一个基础形状必须同时完成六件事，缺一不可：

1. `@guiwei/clay-kit` 组件与参数校验；
2. IR v2 节点类型与规范化；
3. 编译器白名单与资源预算；
4. `@guiwei/clay-render` 的几何构建、材质与五视图支持；
5. 单元测试、渲染回归与尺寸/资源门禁测试；
6. 模型格式与语言文档同步。

新节点的 Kit 版本门禁与 IR 版本独立：IR 仍为 v2，`clay-kit/3` 新增 `Cable`/`Strap`/`Frame`/`Coil`；`clay-kit/2` 的 11 类 Source 继续可编译，但不能在旧 Kit 下使用新组件。

约束：一次只新增一个形状；新增前先用现有 15 类形状的组合与近似验证确实不足；不得以“未准入的一次性组件”“类别专用组件”或外部网格绕过准入；新增形状不得引入独立几何引擎。

## 8. 失败语义

- 非法数值、退化参数、资源超限、执行不安全与非确定性属于编译失败，返回结构化问题（阶段、错误码、Source 路径、消息与修正建议）。
- 编译失败不产生可确认内容，不静默删除部件、不替换为盒子、不回退旧配方。
- 低分段、近似与简化是合法风格手段；为保证通过门禁而降低几何细节属于门禁绕过，不允许。
- 视觉质量不达标的配方由 AI 在修正预算内依据结构化问题与五视图修改，不能通过删除关键辨识部件“通过”。
- 常见质量失败不属于编译失败：实心盒子、外凸平板标签、通体同色、默认比例、缺内腔或盖缝、缺提手/镜头/轮子等关键件、部件悬空或互穿、形状词错（回转体做方盒）、整体倾倒。这些由配方自检与视觉评价处理，编译器只负责语法、安全、预算、IR 与尺寸门禁。
- 作者侧自检只能依据编译统计（节点/部件/三角面）与源码结构；包围盒与主色未回传时，不得声称验证了它们，也不得声称看过渲染图。

## 9. 边界与扩展

- **明确不提供**：自由曲面、NURBS、螺纹、褶皱织物、文字贴图、复杂有机体（人体、动物、植物细节）、外部网格导入与高保真 CAD 造型。这些物品超出当前表达能力，不以降低质量的方式假装支持。
- **无几何引擎**：不引入 Geometry Kernel、Manifold、WASM 或 CSG 运算层；所有几何由基础形状参数与 `@guiwei/clay-render` 的纯 TS 构建器完成。
- **语言扩展**：能力扩展只有两条路径——新增基础形状（走第 7 节准入）或 IR 版本演进；两者都要求实现、测试与文档同步，并由工程治理，AI 不能动态扩展。

## 10. 相关文档

- Source 与 IR v2 格式契约：[模型格式](./model-format.md)
- 六阶段生成、5 个工具与预算：[模型生成](./model-generation.md)
- 五视图渲染与实例变换：[模型渲染](./model-rendering.md)
- 技术门禁与视觉自检：[模型评价](./model-evaluation.md)
- 工程维护的 canonical 配方：[参数化 Clay 配方](./parametric-clay-recipes.md) · [模型内容库](./model-assets.md)
- 语言与形状的实现级契约：[Clay 模型生成器实现级设计](../implementation/clay-model-generator-design.md)
