# 模型格式：受限 Clay TSX 与 Clay Scene IR v2

本文回答模型内容由哪些格式组成、Source 与 IR 的契约如何划分、IR v2 的节点与身份如何定义，以及格式层的确定性、版本与校验边界。它位于后端模型的格式层，是内容身份与跨端消费的权威；语言书写规则见 [Clay 配方语言](./clay-recipe-language.md)，渲染如何消费 IR 见 [模型渲染](./model-rendering.md)，实现级字段与哈希细节见 [Clay 模型生成器实现级设计](../implementation/clay-model-generator-design.md)。

## 1. 边界与不变式

模型系统只有两种原生内容格式：

```text
受限 Clay TSX Source → Clay Compiler → Clay Scene IR v2
```

- **Source** 是唯一可修订的创作内容；它是受限 TSX 模块，只被服务端编译器在沙箱内执行，不被任何客户端或渲染进程执行。
- **IR** 是唯一运行内容；它是纯数据语义场景树，客户端、后台渲染、测量和视觉自检都消费同一份 IR。
- **不存在第三种模型格式**：不保存 GLB、LOD、任意三角网格、贴图或外部模型引用；三角面与 `BufferGeometry` 只是渲染实现按 IR 生成的派生缓存。
- **IR 不可执行**：不包含表达式、闭包、函数、Source 文本、文件地址或供应商对象；所有参数都已展开为有限数、字符串、布尔、数组和普通对象。
- **确定性**：相同规范化 Source、相同编译输入和相同版本向量必须产生相同 IR、相同测量统计和相同哈希。

## 2. Source 契约

Source 是单个受限 TSX 模块，必须且只能有一个默认导出的配方函数：

```tsx
export default function recipe(props: RecipeProps) {
  return <Group>...</Group>;
}
```

`RecipeProps` 由编译器注入：

| 字段 | 语义 |
|---|---|
| `color` | 物品主色（`#rrggbb`），派生 Clay palette 的 primary/secondary/accent |
| `size` | 目标原型包围尺寸 `[width, height, depth]`，单位 cm |
| `seed` | 可选确定性种子，只能派生稳定尺寸、重复数量与装饰变化 |

Source 只允许 Clay Kit 组件、Kit 纯函数、局部变量、局部数组、条件表达式、简单 `map()` 与确定性数学；禁止网络、文件、环境变量、随机数、时间、动态代码、宿主对象、无限执行和外部资源。语法的完整白名单与组件参数见 [Clay 配方语言](./clay-recipe-language.md)。

Source 不按物品名称、类别或 canonical 模型 id 选择几何骨架；不存在“给这个名称返回那个模板”的分支。新增物品由 AI 直接构造部件与参数关系。

## 3. IR v2 结构

IR 顶层结构：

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

- `palette` 提供 primary/secondary/accent（由物品主色派生）与 paper/ink/light/dark/rubber/glow 等固定语义色；
- `root` 是根节点，通常是 Group；
- 节点的公共字段为 `transform`（position/rotation/scale）与 `material`（color、roughness、metalness，必要时 opacity/emissive）；
- 节点只引用自身的参数，不建立跨节点的名称引用图或可执行关系。

节点种类共 15 类，对应 15 个基础形状：

| `kind` | 基础形状 | 参数语义 |
|---|---|---|
| `group` | Group | 纯变换容器；包含 `children`，是唯一允许嵌套子节点的节点 |
| `box` | Box | `size` 三边尺寸；`radius` 圆角半径（默认 0.6，按最短边/2.2 钳制，0 为直角盒）；`chamfer` 直倒角宽度（默认 0，与 `radius` 互斥，按最短边/4 钳制）；`smoothness` 1–6 |
| `cylinder` | Cyl | `radius` 底半径（默认 3）；`radiusTop` 顶半径（默认同底，0 为圆锥）；`height`（默认 10）；`segments` 3–96（默认 24，低分段可得到棱柱） |
| `sphere` | Sphere | `radius`（默认 4）；`widthSegments` 3–96 / `heightSegments` 2–96；`thetaStart` 0–π（默认 0）与 `thetaLength` 0–π（默认 π）限定纬度范围；二者之和 ≤π；椭球由 `transform.scale` 表达 |
| `lathe` | Lathe | `points` 为 2–64 个 `[radius≥0, y]`，绕局部 Y 轴回转；`segments` 3–96（默认 28）；首尾半径为零时封闭 |
| `torus` | Torus | `radius`（默认 5）、`tube`（默认 1）均 >0；`radialSegments` 3–48（默认 8）、`tubularSegments` 3–128（默认 24）；`arc` 0–2π（默认 2π，小于 2π 得到圆环弧） |
| `circle` | Circle | `radius`（默认 5）；`innerRadius` 0 到小于 `radius`（默认 0，大于 0 得到圆环片）；`segments` 3–96（默认 24）；局部 XY 平面、法线 +Z、单面 |
| `plate` | Plate | `points` 外轮廓 3–64 点（简单闭合、不自交、不连续共线）；`holes` 0–8 个孔洞（各自 3–64 点、位于外轮廓内且互不相交/嵌套）；`thickness` >0（默认 0.6）；在局部 XY 平面三角化后沿 +Z 居中成体 |
| `wedge` | Wedge | `size` 底面 `[width,depth]` 均 >0；`height` >0（默认 5）；`frontHeight` 0 到小于 `height`（默认 0，0 为三角楔）；底面在局部 XZ 平面，-Z 为高侧 |
| `capsule` | Capsule | `radius` >0（默认 1.5）；`length` 圆柱段长度 ≥0（默认 4，0 退化为球）；`radialSegments` 3–96（默认 24）、`capSegments` 2–32（默认 8）；轴 = 局部 Y |
| `tube` | Tube | `0 < innerRadius < outerRadius`（默认 3/2）；`height` >0（默认 10）；`segments` 3–96（默认 24）；内外半径差即壁厚，带环形端面 |
| `cable` | Cable | 折线中心线 `points` 2–32 个 `[x,y,z]`（连续、无重复点、无零长度段）；`radius` >0（必填）；`cap` `flat`/`round`/`none`（默认 `flat`）；`radialSegments` 3–24（默认 12）；`capSegments` 2–8（默认 4，仅 `round` 使用）；用于数据线、软管、圆提手、灯杆 |
| `strap` | Strap | 折线中心线 `points` 2–32 个 `[x,y,z]`；`width` >0、`thickness` >0；`up` 宽度方向参考向量（默认 `[0,1,0]`，不得为零或与路径切线平行）；`cap` `flat`/`none`（默认 `flat`）；用于包带、表带、腰带、扁提手 |
| `frame` | Frame | 圆角矩形闭合开口框：`width`/`height` >0；`cornerRadius` 必填，0 到 `min(width,height)/2`；`rimWidth` >0 且小于 `min(width,height)/2`；`depth` >0（沿 Z 居中）；`cornerSegments` 2–16（默认 6）；必须形成真实开口；用于眼镜框、包口、矩形提手环 |
| `coil` | Coil | 螺旋圆管：`radius` >0、`wireRadius` >0；`turns` >0 且 ≤20；`pitch` >0（总高 `turns×pitch`，沿 Y 居中）；`segmentsPerTurn` 4–64（默认 16）；`radialSegments` 3–24（默认 12）；`cap` 同 Cable；`handedness` `right`/`left`（默认 `right`）；中心线总点数 ≤512；用于盘绕线缆、弹簧、软管 |

字段名、取值范围、默认值与三角面数的唯一机器可读源是 `packages/shared` 的 IR schema 与 `@guiwei/clay-kit` 的类型定义；本表只定义语义，不重复维护数值表。新增形状的完整准入见[Clay 配方语言](./clay-recipe-language.md)§7。

`cable`/`strap`/`frame`/`coil` 只在 `kitVersion` 为 `clay-kit/3` 及以上时合法；`clay-kit/2` 内容只含前 11 类节点，继续可读、可渲染与可校验，但新节点不会在旧 Kit 版本下被静默降级。

## 4. 坐标、单位与量化

- 长度单位固定为 cm；旋转为弧度；颜色为小写 `#rrggbb`；容量相关概念不属于模型格式。
- 坐标系固定为 Y 轴向上、原点位于模型底部中心、局部 +Z 为正面。
- 所有数字必须是有限数，并按 IR 版本固定的精度量化（当前规范化精度为 4 位小数），保证 canonical JSON 与哈希稳定。
- `NaN`、无穷、负尺寸、非法颜色、循环引用和未知字段都使编译失败，不做猜测性修正。

## 5. 身份、哈希与版本

| 身份 | 输入 | 用途 |
|---|---|---|
| Source 身份 | `sha256(normalizeSource(source))`；规范化包括 BOM、CRLF、行尾空白、首尾空行与末尾换行 | 修订、审计、编译缓存、工作区与检查点 |
| IR 身份 | 规范化 IR 与版本向量 | 运行、渲染、测量缓存 |
| revision 身份 | `(model_id, content_digest)`；`content_digest` 覆盖 Source、IR、资产集合、版本向量与 RuntimeProfile | 内容登记、物品绑定、当前发布指针 |
| 实例身份 | revision 身份 + 颜色 + 展示尺寸 + 朝向 | 场景实例与详情预览 |
| 图片身份 | 实例身份 + 视图 + 预设 + 渲染构建版本 | 预览、评价证据与图片复用 |
| 评价身份 | revision 身份 + 目标快照 + 图片身份 + 评价规则与调用版本 | 防止评价证据串用 |

版本向量结构固定为 `guiwei.clay.version-vector`，字段为 `irVersion`、`kitVersion`、`compilerVersion`、`sandboxVersion`、`rendererVersion`、`presetVersion`、`viewSetVersion`；共享 schema 的 `ClayIRVersionVector` 是唯一结构源。任一版本变化都使匹配的派生缓存失效；缓存命中不能绕过当前版本的技术门禁。当前 IR 版本为 2，当前 Kit 版本为 `clay-kit/3`；运行面只接受 IR v2，IR v1 已退役。`clay-kit/2` 的 11 类节点内容继续可读/可渲染，但未包含 kit 3 新节点；旧 Kit 内容重新编译时必须按当前编译器产出 `clay-kit/3`。系统发行物的版本向量必须与当前运行面完全一致，`clay-kit/2` 内容明确拒绝导入，只能重新构建，不存在静默转换。

`irHash` 是 IR v2 canonical JSON 的 SHA-256 小写十六进制摘要；canonical JSON 的键排序、4 位小数量化与数字格式规则属于版本语义。`format`、`version`、`kitVersion` 都在 IR 内参与哈希，因此版本或 Kit 语义变化必然改变 IR 身份。

工作区、检查点与 revision 保存同一份 canonical Source 文本与同一个 `sourceHash`；非规范空白、CRLF、首尾空行或缺少结尾换行不构成身份冲突。`source_conflict` 只表示 Source 被并发替换，或编译结果属于另一个版本。

## 6. 校验与技术门禁

编译器在写出 IR 之前完成与格式相关的全部校验：

1. Source 字节数、AST 节点数、执行时间与内存预算；
2. 语法白名单与沙箱边界；
3. 组件参数的类型、范围与有限性；
4. IR schema 校验、节点数、装配深度、部件数与三角面预算；
5. 三轴包围盒尺寸与目标 `props.size` 的偏差检查；
6. canonical JSON 与哈希计算。

尺寸门禁按三个轴分别计算容差，一个轴通过不掩盖另一个轴的偏差；绝对容差与相对容差是版本化代码常量，由 canonical 与开放物品校准确定，文档不另设一套数值。尺寸失败只返回问题，不自动整体缩放 Source。

## 7. 边界与扩展

- **不引入几何引擎**：不提供独立几何内核、三方几何库或 CSG 等几何运算层；Plate 的三角化、Wedge 的斜面、Capsule 与 Tube 的壳体、Cable/Coil 的圆管与 Strap 的带面都由 `@guiwei/clay-render` 内纯 TS 构造器直接生成。
- **不支持高保真 CAD 能力**：自由曲面、NURBS、螺纹、褶皱、文字贴图、复杂有机体与外部网格导入不属于格式能力；需要这些形态的物品超出当前覆盖边界。
- **新增节点必须完整准入**：Kit 组件、IR 节点、编译器白名单、渲染支持、测试和格式文档六项同时具备，一次只加一个，不允许以未准入节点或对象专用字段绕过。
- **IR 版本演进**：不兼容语义变化提升 `version` 并提供数据重建方案；运行面只认当前版本，不做多版本运行兼容。

## 8. 相关文档

- 语言、15 类基础形状与新增形状准入：[Clay 配方语言](./clay-recipe-language.md)
- 六阶段生成与错误修正：[模型生成](./model-generation.md)
- 渲染消费 IR 的方式：[模型渲染](./model-rendering.md)
- 技术门禁、视觉自检与质量验收：[模型评价](./model-evaluation.md)
- revision、预览确认、发布与绑定：[模型库](./model-library.md) · [模型管理](./model-management.md)
- 实现级字段、哈希、预算与迁移：[Clay 模型生成器实现级设计](../implementation/clay-model-generator-design.md)

## 附录：基础形状参数速查

| 形状 | 关键参数 | 用途与边界 |
|---|---|---|
| `Group` | 子节点、变换 | 组合与变换，不产生几何 |
| `Box` | `size`、`radius`、`chamfer`、`smoothness` | 圆角盒与直倒角盒；薄板用薄尺寸；`radius` 与 `chamfer` 互斥 |
| `Cyl` | `radius`、`radiusTop`、`height`、`segments` | 圆柱/圆台/圆锥；`segments` 支持棱柱 |
| `Sphere` | `radius`、`widthSegments`、`heightSegments`、`thetaStart`、`thetaLength`、`scale` | 球/椭球/半球/球缺 |
| `Lathe` | 剖面点列、`segments` | 回转体、瓶身、碗、管状轮廓 |
| `Torus` | `radius`、`tube`、`arc` | 环、弯管、提手、半圆结构 |
| `Circle` | `radius`、`innerRadius`、`segments` | 圆片、垫圈、平面圆环 |
| `Plate` | `points`、`holes`、`thickness` | 平板、支架、孔板、任意棱柱近似；局部 XY 平面 |
| `Wedge` | `size`、`height`、`frontHeight` | 楔形、斜面块、鞋跟类结构；-Z 为高侧 |
| `Capsule` | `radius`、`length`、`radialSegments`、`capSegments` | 胶囊体、圆角长条 |
| `Tube` | `outerRadius`、`innerRadius`、`height`、`segments` | 空心管、管件、环形截面 |
| `Cable` | `points`、`radius`、`cap`、`radialSegments`、`capSegments` | 折线圆管；数据线、软管、圆提手、灯杆 |
| `Strap` | `points`、`width`、`thickness`、`up`、`cap` | 折线矩形截面带；包带、表带、腰带、扁提手 |
| `Frame` | `width`、`height`、`cornerRadius`、`rimWidth`、`depth`、`cornerSegments` | 圆角矩形开口框；眼镜框、包口、矩形提手环 |
| `Coil` | `radius`、`wireRadius`、`turns`、`pitch`、`segmentsPerTurn`、`radialSegments`、`cap`、`handedness` | 螺旋圆管；盘绕线缆、弹簧、软管 |

所有形状共享材质参数（颜色、粗糙度、金属度、不透明度、自发光）与局部变换（位置、旋转、缩放）。单位固定为 cm；颜色只来自实例色、`shade` 与 `palette` 派生。新增形状必须同时具备 Kit 组件、IR 节点、编译器白名单、渲染实现、测试与本文档条目，一次只新增一个。
