# 摆放结构与容量（Placement & Capacity）

> 定位：空间层级、柜体结构 JSON、稳定格位、叠放布局与件位容量的**服务端权威设计**，以及结构编辑迁移、移动/复制/删除、并发与幂等。前端只消费共享纯函数与场景 DTO，不自行定义结构语义。数据表见 [persistence.md](./persistence.md)；HTTP 端点总表见 [api.md](./api.md)。
>
> 需求追溯：[需求分析](../requirements-analysis.md) FR-201～FR-205（房间/柜子/结构编辑不丢物品/位置树）、FR-301～FR-305（收纳盒/叠放/整体移动/删除/排序）、FR-401～FR-406（物品位置与集合）、FR-1001（结构迁移待归位提醒）、FR-1204（三端共享 Core）、NFR-101（场景接口时延）、NFR-204（数据完整性）、NFR-406（业务规则只实现一次）、C-05（乐观锁 + 冲突提示）、A-08（场景规模假设）。
>
> **容量口径**：容量是**可配置的展示信息**，只展示占用估算与提示，**不校验、不阻止任何写入、不产生容量错误**。本文相关描述只返回 `usedPoints/capacityPoints/over` 供 UI 展示。

## 1. 目的与范围

- **覆盖**：房间→柜子→格位→容器→物品的层级与包含关系；柜体结构 JSON 与格位确定性生成；格位内叠放布局；件位容量展示；结构编辑的 validate/apply 迁移；移动/复制/删除；多人并发与幂等。
- **不覆盖**：库存与批次（见 [inventory-and-catalog.md](./inventory-and-catalog.md)）、3D 渲染与性能预算（见 [browser-server-architecture.md](../browser-server-architecture.md)）、模型资产（见 [model-assets.md](./model-assets.md)）。
- **设计立场**：
  1. **服务端权威**：结构与位置是服务端事实；客户端是同一算法的预览副本，允许暂时不一致，提交时以服务端结果为准。
  2. **确定性优先**：给定结构 JSON 与修订号，格位集合、坐标、容量完全确定；同一份输入在前后端产出同一结果。
  3. **稳定标识**：格位 key 由稳定 id 派生，结构增删改不改变既有格位语义，物品不因「重排行」而换层。
  4. **容量与布局解耦**：容量回答「还能放几个对象」，布局回答「怎么摆」；二者独立校验、独立呈现。
  5. **迁移不丢物品**：任何结构变更的最差结果是物品进入「待归位」，绝不静默删除。
  6. **三端同一 Core**：格位生成、叠放布局、容量计算、位置路径（`formatLocationPath`）在共享 Core 中只实现一份；iPhone/iPad/PC 的差异只允许出现在 `platform/` 与壳层。PC 管理台只能编排 Core 能力与服务端接口，不得另写容量/布局/迁移规则。

## 2. 术语与单位

| 术语 | 定义 | 注意 |
|------|------|------|
| 房间 `Room` | 家庭内的空间分组 | 仅分组，不参与容量 |
| 柜子 `Cabinet` | 结构 JSON 的所有者；物理尺寸 w/h/d（cm） | 结构与其修订号绑定 |
| 结构 `structure` | 参数化 JSON：模板、尺寸、分区、行、格数、门型、材质、选项 | 唯一契约，前后端共享 schema |
| 格位 `Cell` | 摆放的最小物理容器，由结构确定性生成 | 服务端物化，客户端不创建 |
| `cell_key` | 全局唯一格位标识：`cab-<柜体短id>-s<sectionId>:r<rowId>:c<slot>`，由分区 id/行 id/格序号字面拼接 | 不是数组下标；前端视为不透明键，不解析不拼接；服务端按前缀解析柜体 |
| 分区 `section` | 柜体横向分栏，占宽度比例 | 有稳定 `id` |
| 行 `row` | 分区内的层，kind ∈ shelf/drawer/hanging | 有稳定 `id` |
| 容器 `Container` | 收纳盒/篮/分隔盒/堆叠箱；可放格位或嵌套一层 | 顶层参与叠放布局 |
| 顶层容器 | 无 `parentContainerId`，直接位于格位内 | 参与 layer/column/units |
| 子容器 | `parentContainerId` 指向顶层容器 | 持久化层 `cell_id` 为空，位置由父盒派生；不参与格位叠放，受父容器容量约束 |
| 叠放坐标 `placement` | `{layer, column, units}` | 见 §5 |
| 层 `layer` | 0 = 落格位底面，向上递增 | 层号连续 |
| 列序 `column` | 同层内的稳定排序键 | 只决定先后，不决定像素 |
| 占位单位 `units` | 同层横向相对占位（1–4 整数） | 同层归一化 |
| 件位 `point` | 容量展示单位；格位/容器容量以「件位」计 | 与库存单位正交；只做展示 |
| 容量配置 | 柜体/层/收纳盒可配置实际容量 | 不构成写入限制 |
| 待归位 `inbox` | 无格位、无容器的物品或容器 | 迁移的安全目的地 |
| 结构修订 `structure_revision` | 每次结构 apply 递增 | 与 `version`（乐观锁）不同 |
| 乐观锁 `version` | 实体并发控制版本号 | 请求必须携带期望值 |

> 命名纪律：API 与共享包统一使用 `cellKey`、`structureRevision`、`capacityPoints`、`usedPoints`；数据库列使用 snake_case。旧数据字段（如仅记录单列叠放序号的 `stackIndex`）只作读取兼容，由 `resolveStackPlacement` 归一化为 `{layer,column,units}`，写入一律落 `placement`。

## 3. 前后端权威分工

| 关注点 | 服务端（权威） | 客户端（副本/预览） | 边界 |
|--------|----------------|----------------------|------|
| 结构 JSON 合法性 | Zod 校验、比例/规模/尺寸规则、拒绝非法结构 | 同一共享 schema 即时校验 | 客户端校验失败不发请求；服务端失败透传字段级错误 |
| 格位生成 | 物化 `cells`（apply 时）；场景 DTO 输出 | 用同一 `generateCells` 预览/渲染 | 以服务端物化集合为唯一事实；客户端不得发明格位 |
| 叠放布局 | 校验 placement 合法性、归一化层号、写库 | 用同一 `layoutContainerStack` 计算呈现比例 | 非法 placement 由服务端拒绝；客户端只做提示 |
| 容量 | 计算 `{usedPoints, capacityPoints, over, displayOnly}` 供展示；不阻断写入 | 用同一纯函数即时显示 `4 / 6 件位`；不灰显阻止 | 容量不是错误；客户端只展示估算 |
| 结构迁移 | 事务内迁移物品/容器、写修订报告 | 提交前展示影响评估（validate 结果） | 迁移目的地只能由服务端决定；客户端只展示 |
| 物品位置 | 写入并派生 cabinet/cell/container 三元组 | 层级位置选择器（含子盒）、面包屑 | 客户端不得直接写派生字段 |
| 3D 场景 | 输出场景 DTO（含 ETag） | 渲染、缓存、失效重取 | 场景只是渲染输入，不是数据源 |
| 冲突 | 版本/幂等校验，返回冲突明细 | 提示「内容已更新」并提供刷新 | 服务端不自动合并；客户端不做静默重放 |

## 4. 空间模型与结构

### 4.1 层级与两类关系

```text
Space（家庭）
└─ Room
   └─ Cabinet ── structure JSON
      └─ Cell（由结构生成）
         ├─ Container（顶层，参与叠放）── Container（子容器，最多一层）
         └─ Item（可直接在格位，也可在容器内）
```

| 关系 | 表达 | 约束 |
|------|------|------|
| 包含（containment） | `container.parent_container_id`、`item.container_id` | 容器嵌套深度 ≤1；物品与格位/容器二选一 |
| 并排/叠放（side-by-side & stacking） | 顶层容器的 `placement{layer,column,units}` | 只在同一格位内；子容器不参与 |
| 物品归属 | `item.cabinet_id + cell_id + container_id` | 位置三元组由服务端派生，客户端不直接写 |

- 物品与容器同属**同一家庭、同一柜子**才能形成位置关系；跨柜移动是显式操作，不是直接改外键。
- 没有格位也没有容器的物品/容器 = 待归位（inbox）；`cabinet_id` 可保留用于上下文，但位置选择器以 inbox 呈现。
- 顶层容器以 `cell_id` 绑定格位、`parent_container_id` 为空；子容器 `cell_id = NULL`、`parent_container_id` 指向顶层容器，位置由父盒派生。容器嵌套深度上限为 1：创建子容器时父容器必须是同一格位的顶层容器，子容器不能继续作为父容器。
- 读取路径的 `ContainerDTO.cellKey` 对子容器取直接父容器所在格位；按格位查询容器只返回顶层容器，待归位筛选只包含 `cell_id` 与 `parent_container_id` 都为空的容器。
- 位置树格位的 `containers` 只列顶层容器摘要，顶层摘要的 `children` 承载直接子盒摘要；客户端据此把子盒内物品解析为 `房间 / 柜体 / 格位 / 父盒 / 子盒`；位置选择器同时消费 `containers` 与 `children`，父盒和直接子盒都可作为物品放置目标，叠放消费者仍只读取顶层容器集合。

### 4.2 结构 JSON

```jsonc
{
  "schema": "guiwei.cabinet/2",       // 结构契约标识；不兼容变更才换标识
  "template": "wardrobe",             // wardrobe|drawer_unit|wall_cabinet|bookshelf|shoe_rack|custom
  "dimsCm": { "w": 180, "h": 220, "d": 60 },
  "sections": [
    { "id": "0", "widthRatio": 0.6,
      "rows": [
        { "id": "0", "heightRatio": 0.3, "kind": "shelf", "slots": 2 },
        { "id": "1", "heightRatio": 0.3, "kind": "shelf", "slots": 3, "capacity": 6 },
        { "id": "2", "heightRatio": 0.4, "kind": "drawer", "slots": 1 }
      ] }
  ],
  "doors": { "type": "hinged", "count": 2, "handle": "edge", "openAngleDeg": 98 },
  "material": { "carcass": "cream", "front": "cream", "handle": "metal" },
  "options": { "showBackPanel": true, "skirtingCm": 4 }
}
```

| 校验项 | 规则 | 失败码 |
|--------|------|--------|
| `schema` | 必须为当前支持的结构契约标识 | 422 `STRUCTURE_INVALID` |
| `dimsCm` | w/h 30–300、d 15–100，1 位小数 | 422（字段级） |
| `sections` | 1–4 个；`widthRatio` 之和 = 1（±0.001） | 422 |
| `rows` | 每分区 1–12 行；`heightRatio` 之和 = 1（±0.001） | 422 |
| `slots` | 1–4；`hanging` 固定 1 | 422 |
| `capacity` | 可选整数 1–20，覆盖该行格位默认件位 | 422 越界 |
| 规模上限 | 行总数 ≤20、格位总数 ≤200 | 422 `STRUCTURE_TOO_LARGE` |
| `id` | 稳定、创建后不可复用、`^[a-z0-9_-]{1,16}$`；分区 id 在柜体内唯一，行 id 在所属分区内唯一 | 422 `STRUCTURE_ID_INVALID` |
| `doors` | type ∈ none/hinged/sliding；count 1–4；`openAngleDeg` 60–120 | 422 |
| `material` | carcass/front ∈ cream/oak/walnut/ash；handle ∈ metal/wood/none | 422 |

- **模板不是校验豁免**：模板只影响新建时的默认结构与材质预填；保存时必须作为完整结构独立合法。
- **id 不可复用**：删除的分区/行 id 不得分配给新元素；编辑器必须保留既有 id，新增元素由服务端或共享 id 生成器分配。
- 比例使用 0–1 归一化，渲染时乘以物理尺寸；不使用像素或百分比字符串，避免 2D 立面与 3D 几何分叉。
- **规模上限是前瞻校验**：行总数 ≤20、格位总数 ≤200 保留给未来的自定义结构；当前五种模板的格位数低于该上限，正常编辑不会触发，不视为模板缺陷。

### 4.3 稳定 `cell_key` 与确定性生成

```ts
// packages/shared/cabinet/generateCells.ts
export function generateCells(
  cabinetId: string,
  structure: CabinetStructure,
  revision: number,
): CellDTO[]; // 纯函数：不读时钟、不随机、不访问 IO
```

```text
cabinetShortId = cabinet UUID 前 8 位小写十六进制（不含分隔符）
cell_key = `cab-${cabinetShortId}-s${section.id}:r${row.id}:c${slotIndex}`   // 例 "cab-0193a1f2-s0:r2:c1"（section.id="0", row.id="2"）
x = Σ(前分区 widthRatio) + (分区宽 / slots) × slotIndex
y = Σ(同分区上方行 heightRatio)
w = 分区宽 / slots；h = 该行 heightRatio
kind = row.kind；capacityPoints = row.capacity ?? DEFAULT[kind]
输出按 (sectionIndex, rowIndex, slotIndex) 升序，保证跨端顺序一致
```

- **id 与示例约定**：`section.id`/`row.id` 使用无前缀的稳定 id（如 `"0"`、`"2"`，白名单同 §4.2）；公式中的 `s`/`r`/`c` 只是拼接标记，不属于 id，避免生成 `ss0:rr0` 这类双前缀 key。前端把 `cellKey` 当作不透明字符串，不解析、不拼接。
- **坐标约定**：x 向右、y 自上而下，均为 0–1 归一化；3D 映射 `worldX = (x + w/2 - 0.5) × W`、`worldY = (0.5 - y - h/2) × H`。
- **稳定性来源**：key 依赖柜体短 id、分区 id、行 id、该行内格序号；插入/删除/重排行不改变既有 key，因此物品停留在原格位语义上。**列数变化会改变格序号**（`slots` 从 2 变 3 时 `c:2` 才出现，`c:0/c:1` 不变）；缩列时被移除 key 上的物品进入待归位。
- **`cellKey` 解析契约**：`parseCellKey` 只接受 `cab-` 前缀 + 8 位小写十六进制短 id + 三组冒号分隔（`s<sectionId>`、`r<rowId>`、`c<slot>`）；`section.id`/`row.id` 白名单 `[A-Za-z0-9_-]{1,16}`；`slot` 为非负整数。前缀、分隔符或段格式不符时返回 `null`，读路径不按位置序号猜测或回退解析；活动格位与共享 `generateCells` 生成集合不一致时，由结构 apply 在同一事务内按 INV-CELL-2 拒绝（422 `MIGRATION_FAILED`，整体回滚）。
- **唯一性**：`cell_key` 全局唯一（含柜体短 id，B-08）；分区 id 在柜体内唯一、行 id 在所属分区内唯一，加上行内 slot 序号后组合 key 不会重复，因此不要求行 id 跨分区唯一。`cells` 索引为 `UNIQUE (cell_key) WHERE deleted_at IS NULL`；同柜内重复生成即视为结构非法（id 重复），返回 422。服务端按 key 前缀解析柜体并校验家庭作用域，URL 仍只携带单个 `cellKey`。
- **Golden 测试**：至少锁定衣柜/抽屉柜/吊柜/书架/鞋柜五种模板的「结构 → 格位 key 集合 + 坐标 + 容量」快照；算法变更必须显式更新快照并评估影响。
- **物化策略**：服务端在 apply 时把格位写入 `cells` 表（作为物品/容器外键目标与查询索引），客户端只使用共享生成器做预览；场景 DTO 同时携带服务端物化的 key/坐标，二者不一致视为缺陷。

## 5. 叠放布局

### 5.1 数据形状

```ts
interface StackPlacement {
  layer: number;   // >=0，0 = 直接落在格位底面
  column: number;  // 同层排序，0..n-1（服务端可重排为连续值）
  units: number;   // 同层横向占位，1..4 的整数
  preset?: "side_by_side" | "one_over_two" | "two_over_one" | "one_over_four" | "two_by_two";
}
```

- 只有**顶层容器**有 placement；子容器跟随父容器，不参与格位布局。
- `preset` 是生成来源标记，便于「换一种叠放方式」时可重算；用户手动调整后清除 preset。

### 5.2 归一化算法

```text
输入：同一 cell 的顶层容器集合（可含缺失 placement 的迁移数据）
1. 按 layer 分组；层号校验为 0..k-1 的连续整数（缺失/重复则 422）
2. 每层内按 (column ASC, createdAt ASC, id ASC) 排序，重写为 0..m-1
3. 每层 Σunits = S；容器 i 的 widthRatio = units_i / S
   xRatio = (前面 units 之和 + units_i / 2) / S      // 中心点
4. 层高比例 `layerHeightRatio = 0.86 / 层数`（总高按格位可用高度的 0.86 均分，逐层等高）；上层容器底边 = 下层顶面
5. 输出 ContainerSlot[]：{containerId, layer, column, units, xRatio, widthRatio, layerHeightRatio}
```

- 归一化是**纯函数** `layoutContainerStack(containers) → ContainerSlot[]`（输入为同格位顶层容器集合），放 `packages/shared/placement`（与 `itemUnits`、`containerUnits`、`capacityOf` 同包）；3D 世界坐标、2D 预览、容量计算、列表排序共用同一输出。
- 宽度只表达相对占位：1 托 2（下层 1 个 units=1，上层 2 个 units=1+1）、2 托 1（下层 2 个 units=1+1，上层 1 个 units=2）、1 托 4、2×2、单列叠加都由数据自然表达，无需像素或硬化坐标。
- 跨层移动通过「上一层/下一层」或预设完成；拖拽排序只改同层 `column`（落库后 3D 重排），不做跨层自由拖拽。

### 5.3 预设排布

| 预设 | 生成规则 | 适用 |
|------|----------|------|
| 并排 | 全部 layer=0，units=1 | 2–4 个小盒 |
| 1 托 2 | layer0: 1 个；layer1: 2 个 | 底层大箱、上层两小盒 |
| 2 托 1 | layer0: 2 个；layer1: 1 个 units=2 | 上层横跨长盒 |
| 1 托 4 | layer0: 1 个；layer1: 4 个 | 小件分格 |
| 2 × 2 | layer0: 2 个；layer1: 2 个 | 稳定双层 |

- 预设生成器 `buildStackPreset(containers, preset)` 也是纯函数；容器数量不足时按现有容器尽量生成并返回 `warning`，不静默丢弃。
- 预设不改变容器数量与内部物品，只改 placement；变更走同一校验与乐观锁。

### 5.4 合法性约束（硬/软边界）

| 约束 | 类型 | 规则 | 违反响应 |
|------|------|------|----------|
| 层号连续 | 硬 | layer 集合 = 0..k-1，无空洞 | 422 `PLACEMENT_INVALID` |
| 单层数量 | 硬 | 每层 ≤8 个容器 | 422 |
| `units` 范围 | 硬 | 整数 1–4 | 422 |
| `column` 唯一 | 硬 | 同层内唯一（服务端可归一化修复） | 归一化后若仍重复则 422 |
| 上层有支撑 | 硬 | layer>0 时 layer-1 非空 | 422 |
| 层高可容纳 | 硬（显式尺寸时） | 显式容器高度 ≤ 层高 ×1.1；否则按默认尺寸推导 | 422 |
| 容器不超格位内尺寸 | 硬（显式尺寸时） | 宽 ≤ 格位内宽、深 ≤ 内深、高 ≤ 内高 | 422 |
| 稳定性建议 | 软 | 上层总 units 明显大于下层时提示「可能不稳」 | 200 + `warnings[]` |
| 可读性 | 软 | 层数 >3 或总容器 >8 提示折叠/隐藏 | 200 + `warnings[]` |

- 硬约束保证数据结构可渲染、可迁移；软约束只影响提示，不阻止保存。**物理稳定性在单家庭场景是建议而非保证**：真实纸箱可以悬挑，软件不应以物理模拟为由拒绝整理。
- placement 变化不影响容量占用（容器自身占位由 kind 决定），也不改变容器内的物品。

## 6. 容量（件位，展示用）

### 6.1 模型

| 对象 | 默认展示件位 | 说明 |
|------|--------------|------|
| 格位 shelf | 6 | 行可配置覆盖值 |
| 格位 drawer | 8 | 抽屉内盘 |
| 格位 hanging | 4 | 挂衣区 |
| 容器 divider | 4 | 分隔盒内部容量 |
| 容器 basket | 6 | 收纳篮 |
| 容器 box | 8 | 收纳盒 |
| 容器 stack | 10 | 堆叠箱 |
| 顶层容器占位 | divider 1 / basket 1.5 / box 2 / stack 2 | 展示父级占用估算 |
| 物品占用 | `min(4, max(1, ceil(quantity / 3)))` | 展示估算，封顶 4 |

```text
格位 usedPoints = Σ直接物品占用 + Σ顶层容器占用
容器 usedPoints = Σ直接物品占用 + Σ子容器占用
capacityPoints = 用户/模板配置值；usedPoints/capacityPoints 只用于展示
```

- 占用计算由共享纯函数 `cellCapacity(kind, override)`、`containerCapacity(kind, override)`、`itemUnits(item)`、`containerUnits(container)`、`usedUnitsOf(target, items, containers)` 统一实现；服务端与客户端共用同一来源，但只做展示。
- 容量值可配置：柜体/行/收纳盒可由用户或模板填写实际容量；未配置时使用默认展示值。容器类型决定未配置覆盖时的默认容量；通过 `PATCH /containers/{id}` 修改类型后，未配置覆盖的展示容量随新类型默认值计算，已配置的覆盖值保持显式配置。
- 物品在容器内时只计容器内部估算，不重复计入格位；顶层容器本身计入格位估算。
- 库存数量不影响容量展示：一条库存记录就是一条记录。
- 渲染上限（格位直显 4 件、集合叠 3 个副本、盒内直显 4 件）是纯客户端呈现常量，与容量展示无关。

### 6.2 展示与响应

- 服务端在场景 DTO、格位/容器详情、管理台统计中返回 `{usedPoints, capacityPoints, over, displayOnly}`，供 UI 展示占用与提示。
- `over = max(0, usedPoints − capacityPoints)`；`displayOnly` 恒为 `true`。`usedPoints`/`over` 最多 1 位小数，UI 对整数不显示小数、非整数保留 1 位。
- **任何写路径都不因容量拒绝**：新增/编辑物品、移动、创建/移动/嵌套容器、结构 apply、批量移动、CSV 导入均不产生容量错误；若展示值超出，只返回提示信息或 UI 标记。
- 不存在 `CAPACITY_EXCEEDED` 错误码；客户端也不应因容量阻止提交或灰显目标位置。
- 容量字段口径与位置树/场景/管理台一致；`usedPoints` 为派生值，不落库。

```jsonc
// 场景/详情中的展示字段（不是错误）
{ "capacity": { "usedPoints": 7, "capacityPoints": 6, "over": 1, "displayOnly": true } }
```

## 7. 结构编辑：validate → apply

### 7.1 影响评估（validate）

`POST /cabinets/{id}/structure/validate`：无副作用，请求体 `{structure, version}`，返回 diff 与影响，供编辑页在提交前展示（DTO 以 [api.md](./api.md) §4.3 为准）。

| 字段 | 内容 |
|------|------|
| `cells` | `{kept, added, removed}` 计数 |
| `impact` | `{itemsMovedToInbox, containersMovedToInbox, itemsUnaffected}` |
| `warnings` | 软约束（稳定性、可读性、容量变化提示） |
| `errors` | 字段级错误（schema/比例/规模/id） |
| `previewCells` | 可选的新格位预览（key/坐标），供 2D 立面提前显示 |

- validate 与 apply 使用**同一校验与生成代码**；不允许「validate 通过、apply 拒绝」的规则分叉（并发版本变化除外）。
- 编辑页对影响超过阈值（如将移动 >50 件物品）要求二次确认并显示明细。

### 7.2 应用迁移（apply）

`PUT /cabinets/{id}/structure`，必须携带 `If-Match: W/"<version>"`（缺失返回 428 `PRECONDITION_REQUIRED`）与 `Idempotency-Key`（重放响应头 `Idempotent-Replayed: true`）。

```text
BEGIN（单事务，显式 UoW）
 1. 解析并校验结构；newCells = generateCells(newStructure)
 2. 幂等：若 (cabinetId, idempotencyKey) 已处理 → 直接重放首次结果（replayed=true），跳过版本校验
 3. 版本：`If-Match` 与 cabinets.version 不一致 → 409 `CONFLICT`/`STRUCTURE_CONFLICT`（附当前结构与版本）；缺 `If-Match` → 428
 4. oldCells = 当前未删除格位；kept/removed/added = 按 cell_key 求差
 5. removed 格位上的直接物品 → cell_id=NULL、container_id=NULL（进待归位，保留 cabinet 上下文）
    removed 格位上的顶层容器 → cell_id=NULL、parent_container_id=NULL（容器整体进待归位，子容器与内容物不动）
    写 item_moves(reason=structure_migration) 供历史追溯（同一事务）
 6. removed 格位软删；added 格位若存在同 key 软删行则恢复，否则插入；kept 格位更新分区/行/格序号（section_index/row_index/slot_index）、kind、坐标、容量与 structure_revision
 7. 更新 cabinets.structure、structure_revision+1、version+1
 8. 写 cabinet_structure_revisions（`structure_before/structure_after/migration_report/created_by`）；写 jobs 通知场景失效与搜索重索引
 9. 事务内断言：物品总数不变、每个物品位置合法、格位 key 唯一、活动格位与 `generateCells` 逐项一致（INV-CELL-2：key、分区/行/格序号、kind、坐标、容量、结构修订号；坐标/容量按 `cells` 的 numeric 列精度比较），不一致以 422 `MIGRATION_FAILED` 回滚；容量只计算展示值，不作为断言或拒绝条件
COMMIT → 返回 {cabinet:{id, structureRevision, version}, cells, migration:{kept, added, removed, movedToInbox, containersMovedToInbox, reportRevision, warnings}}
```

- **迁移目的地**固定为待归位（inbox），不自动塞进第一个格位：自动落位会把「整理结果」伪装成「数据迁移」，用户无法区分。空间页「待归位 N 件」入口 + 迁移报告是唯一交代方式。**待归位容器**（无格位、无父容器）需要持久化层允许「未删除但无祖先」的容器行，其精确约束与 [persistence.md](./persistence.md) §3.2 对齐（见 §11 边界与扩展点）。
- 迁移报告持久化（`cabinet_structure_revisions.migration_report`），支持事后查看「哪次改结构把哪些东西挪到了哪里」。
- **失败模式**：校验失败 422 `STRUCTURE_INVALID` 无写入；版本过期 409 `CONFLICT`/`STRUCTURE_CONFLICT` 无写入；迁移执行异常 422 `MIGRATION_FAILED`（事务已回滚）；缺 `If-Match` 返回 428；客户端超时后用同一幂等键重放，得到首次结果而不是重复迁移。
- **不变量**（可测试）：物品总数守恒；保留 key 的物品仍在原 key；A→B→A 往返后同一 key 的物品回到原格；每个物品要么有合法位置，要么在 inbox；不产生孤儿容器；容量展示值可超出，不阻断 apply。
- **结构用例矩阵**：加层/删层/改列数/加分区/删分区/改 kind/改容量/调整顺序/最大规模/重复 id/缺 id；每例断言物品计数、迁移报告、格位集合与容量展示值。属性测试见 [testing-and-quality.md](./testing-and-quality.md) §5。

## 8. 移动、复制与删除

| 操作 | 语义 | 事务/不变量 | 失败 |
|------|------|-------------|------|
| 移动物品 | `POST /items/{id}/move`（头：`If-Match: W/"<item.version>"`、`Idempotency-Key`；体：`{ "to": { cellKey?, containerId?, inbox? } }`） | 校验目标家庭/柜子、容器深度、位置合法性；服务端派生 cabinet/cell/container；容量只返回展示值 | 409 `CONFLICT`；422 `LOCATION_INVALID` |
| 移动容器 | `POST /containers/{id}/move`（头：`If-Match: W/"<container.version>"`、`Idempotency-Key`；体：`{ "to": { cellKey } \| { inbox: true } }`） | 顶层盒连同直接子盒与全部内部物品整体迁移；跨柜时同步子盒与活动物品的 `cabinet_id`，容器内物品 `cell_id` 保持为空；子盒自身移动到格位时脱离父盒成为目标格位顶层盒；移动到待归位时清空格位引用、保留子盒嵌套与柜体上下文；响应计随行活动物品（含子盒内）与直接子盒；不因容量拒绝 | 404 `NOT_FOUND`（目标不存在）；409 `CONFLICT`（版本） |
| 编辑容器属性 | `PATCH /containers/{id} { kind?, name?, color?, capacityPoints?, compartments?, sortOrder? }`（`If-Match`） | 只更新传入字段；顶层盒与子盒同样适用；不改变父子关系、位置与叠放；容量覆盖清空（`null`）恢复类型默认 | 422 校验失败；409 版本冲突 |
| 调整容器叠放坐标 | `PATCH /containers/{id}/placement {layer, column, units}` | 只改单个容器的叠放坐标，重新归一化同格位；不做容量裁决 | 422 `PLACEMENT_INVALID` |
| 整组重排 | `PATCH /cells/{cellKey}/containers/order {ids:[…]}` | 同格位全部顶层容器一次性重排 `column`；事务；ids 不完整或与当前集合不一致 → 409 `STACK_CONFLICT` | 409/422 |
| 删除容器 | `DELETE /containers/{id}?strategy=move_to_parent\|inbox` | 默认 `move_to_parent`：顶层盒的直达物品回到原格位，直接子盒提升为同格位顶层盒并分配不冲突槽位（保留被删盒原槽位供回收站恢复，其余取该层空闲列）；子盒删除时直达物品回到父盒。`inbox`：直达物品与直接子盒进入待归位，子盒内物品随子盒保留；**永不级联删物品**；响应计数只计直接内容物；容量只提示 | 404 `NOT_FOUND`；409 `CONFLICT` |
| 删除柜子 | `DELETE /cabinets/{id}?strategy=inbox` | 软删柜子；先将其物品与容器一次性置为待归位（无位置）；不删除物品；30 天回收站 | 409 若存在进行中的结构编辑/任务 |
| 恢复柜子 | `POST /cabinets/{id}/restore` | 恢复柜子与格位；**不自动重放物品位置**，返回「需重新归位 N 件」清单 | — |
| 复制柜子 | `POST /cabinets/{id}/copy` | 深拷贝结构（新 id 重生成 cell_key）+ 容器 + 物品（新 id，共享图片/模型引用）；容量重新校验；名称加后缀 | 大柜走异步任务，幂等键 = 源柜 id + version |
| 删除房间 | `DELETE /rooms/{id}` | 仅允许空房间；否则 409 要求先移动柜子 | 409 |

- 复制时 `cell_key` 必须按新柜结构重新生成（同一结构 → 同一 key，天然可复制）；物品的 `barcode/photo/model` 可共享内容寻址文件，不复制二进制。
- 删除柜子后物品进入待归位是**安全兜底**而非正常路径：UI 在删除确认中明确「N 件物品将进入待归位」。
- 容器删除的 `strategy=inbox` 用于用户明确希望「先拿出来再整理」；默认上移父级更符合直觉。

## 9. 并发与一致性

| 机制 | 规则 |
|------|------|
| 乐观锁 | `cabinet/item/container/inventory` 均带 `version`；写请求携带 `If-Match: W/"<version>"`；不匹配返回 409（含当前版本），缺失返回 428 `PRECONDITION_REQUIRED` |
| 幂等键 | 结构 apply、移动、复制、删除、批量操作必须携带头部 `Idempotency-Key`；作用域 `(familyId, userId, endpoint, key)`；保存请求哈希，同键不同体返回 409 `IDEMPOTENCY_KEY_REUSED`；TTL 24h；重放优先于版本校验 |
| 锁顺序 | `cabinet → cells → containers → items → inventory`；同一事务内按此顺序取行锁，避免死锁；语句超时 5s |
| 冲突呈现 | 409 返回 `conflict:{entity, expectedVersion, currentVersion, changedBy?, changedAt?}`；客户端显示「已被家人修改」并引导刷新，不做自动合并 |
| 自动合并范围 | 仅限互不影响的展示字段（如容器颜色）可采用「最后写入」；结构与位置一律冲突提示 |
| 场景一致性 | 场景接口 ETag = 柜子版本 + 结构修订 + 物品/容器最大 `updated_at` + 计数；客户端缓存以 ETag 失效，不做本地写合并 |
| 多端失效 | 写成功响应携带新版本；前端失效 `scene`/`items` 查询后重取；SSE 不用于位置同步，只用于异步任务进度 |
| 事务边界 | 结构编辑是单柜单事务；跨柜移动是单事务内的最小集合；复制/导出/批量走异步任务并保证幂等 |

- 两个成员同时改结构时：后提交者拿到 409 与当前版本，必须基于当前结构重新编辑；不允许「强覆盖」。
- 两个成员同时把物品移入同一位置：位置合法性在事务内重新计算；容量只展示，不阻止任一方。
- 结构 apply 与物品移动并发：apply 以柜子 version 为串行化点；移动请求若携带的柜子派生信息已过期，同样得到冲突。

### 9.1 可视化布局模型（柜体非对称分区、收纳盒隔板、叠放编辑）

**柜体非对称结构**
- `sections[].widthRatio` 相互独立且和 = 1；每个分区拥有独立 `rows`（各自 heightRatio 和 = 1），因此左右可以宽窄不同、层数/层高不同。
- 校验边界以 §4.2 为唯一来源：分区 1–4、每分区 1–12 行、`slots` 1–4（hanging 固定 1）、行总数 ≤20、格位总数 ≤200、尺寸 30–300/30–300/15–100 cm。
- 编辑语义：拖动分区竖线在相邻分区之间转移宽度并保持总和；拖动分区内层间横线转移高度；加/删层只影响当前分区并重新均分高度；加/删分区复制当前分区层结构并重新均分宽度；新增元素由共享 id 生成器分配稳定 id。
- 归一化只在边界发生：编辑器拖动时只改相邻两项保持总和，保存时统一归一化（`normalizeSections` 纯函数），避免浮点累计误差；归一化结果写入结构 JSON 后由服务端校验。

**收纳盒内部隔板（视觉分区）**
- `containers.compartments`：`columns[]`（`widthRatio`）+ 每列独立 `rows[]`（`heightRatio`），与柜体结构同构，可复用归一化/拖拽语义。
- 缺省为 1 列 2 层；提供单格/两格/不对称/四格预设；列/层比例和 = 1（±0.001），由共享校验函数校验。
- **隔板只影响视觉，不改变件位容量**（ADR-131）；容量仍由 `container.capacity_points` 或类型默认值决定，避免用户拖隔板时意外改变库存上限。

**叠放可视化与持久化**
- 数据形状 `placement: {layer, column, units}`；`layer ≥0` 连续、同层 `column` 唯一、`units` 1–4；预设：并排、1 托 2、2 托 1、1 托 4、2×2、单列叠加。
- 层高：当前采用等层层高，`layerHeightRatio = 0.86 / 层数`（总高按格位可用高度的 0.86 均分，逐层等高）；接入真实容器尺寸后按实际高度计算。
- 拖拽只改同层 `column` 或通过「上一层/下一层」跨层；支持任意层数与层内组合（固定预设为快捷方式）；保存前归一化 `column` 为连续值。
- 旧数据只有 `stackIndex`：由 `resolveStackPlacement` 映射为 `{layer: stackIndex, column: 0, units: 1}`（单列叠加）；只读兼容，写入一律落 `placement`。
- 所有端（iPhone/iPad/PC/PC 管理台）共用同一份布局数据与共享纯函数/编辑组件；平台差异只在壳层渲染，不在任何端私算格位/容量。

**摆放与物品形态**
| 物品形态 | 摆放表达 |
|----------|----------|
| 硬质单体（相机、工具箱） | 独立 `item`；包围盒由 `dimensionsCm` 决定 |
| 消耗品集合（一箱纸巾、12 瓶水） | 一条记录 + `quantity`/`inventory`；3D 只渲染代表性叠放 |
| 可叠放物（书、盘子） | `dimensionsCm` + 后续 `stackPattern` 扩展（堆/排/挂） |
| 软质物（衣物） | `hanging` 行 + 形状 |
| 参考生成的模型 | 精确 revision 与已保存展示尺寸；布局和绘制消费同一实例变换后的包围信息，不能按空间自行缩小模型 |
| 组合体（相机包里的镜头） | `container_id` 或 `containers` 包含关系 |

- 扩展边界：非矩形格位/斜顶/转角柜当前按矩形处理；`StackPlacement` 可扩展 `zOffset`/`rotationY`/`footprint`/显式 `supports`；接入装箱求解器时替换 `layoutContainerStack` 实现但输出 `ContainerSlot[]` 契约不变。
- 同一格位容器 >8 个时 3D 可读性下降，需要折叠/隐藏策略（§5.4 软约束提示，不阻止保存）。

模型内部展示尺寸与真实尺寸独立，默认值来自模型推断的典型厘米尺寸。独立预览以相机适配，空间内按共享单位呈现；放不下由布局状态处理，不修改物品展示尺寸。变换权威见[共享渲染](./model-rendering.md)。

## 10. 备选与取舍

| 关注点 | 候选 | 结论 | 理由 | 重访条件 |
|--------|------|------|------|----------|
| 格位标识 | 数组索引 vs 稳定 id | **稳定 id** | 插入/删除/重排不改变既有格位语义；索引会让物品静默换层 | 若结构编辑器无法保证 id 稳定（不成立） |
| 格位存储 | 完全计算 vs 物化 | **物化 + 共享生成器** | 外键、查询、统计需要实体；客户端仍需同一算法做预览 | 场景改为一次计算下发全部内容时仍保留物化 |
| 叠放表达 | 坐标/求解器 vs layer+units 相对占位 | **相对占位** | 换柜尺寸自动适配、无像素耦合、易校验；无需物理求解器 | 需要任意角度/悬挑/真实碰撞时引入求解器 |
| 布局合法性 | 全部硬约束 vs 软提示 | **结构/固定尺寸硬，稳定性软** | 硬约束保数据可迁移；物理稳定性不应阻止用户表达 | 出现跌落损坏事故或用户强需求 |
| 容量执行 | 硬阻止 vs 仅展示 | **仅展示，不阻止任何写入** | 容量是配置化展示信息，不是写入限制（ADR-131） | 用户明确要求强制容量约束 |
| 迁移目的地 | 首格位 vs inbox | **inbox** | 不假装迁移成功；用户可感知并处理；测试可断言 | 若 inbox 处理成本高到用户放弃编辑 |
| 嵌套深度 | 无限 vs ≤1 层 | **≤1 层** | 真实家庭以两层为主；渲染/容量/迁移复杂度可控 | 出现明确的三层收纳需求 |
| 容器删除策略 | 级联删 vs 上移 vs inbox | **默认上移 + 可选 inbox，永不删物品** | 防数据丢失；与「回收站」一致 | — |
| 结构编辑算法 | 全量重建 vs diff 迁移 | **diff + 稳定 key** | 全量重建会丢位置；diff 让迁移可报告 | — |
| 容量字段 | 落库计数值 vs 派生 | **派生** | 避免物品/容器变更后容量字段漂移 | 若容量查询成为高频筛选，加缓存列 |

## 11. 边界与扩展点

> 以下为能力边界与扩展触发条件，不进入当前实现依据；重访条件见[架构决策](../decisions.md)。

1. `slots` 变化导致格序号消失时，是否应尝试「就近映射」（如 c2 → c1）而不是一律进 inbox？映射规则是否可解释？
2. 跨柜移动容器时，目标位置非法/深度超限的部分成功策略如何定义？
3. 复制大柜（>200 件）是否走异步任务？任务失败后的半成品副本如何回滚或继续？
4. 叠放层数上限（当前建议 3 层可读、8 个/层）是否需要按家庭配置？
5. 结构修订历史保留多久？是否允许管理员回滚到上一修订（涉及物品二次迁移）？
6. 柜子删除后的恢复是否应记住原 `cell_key` 并尝试回填，还是坚持只给待归位清单？
7. 容量展示在管理台是否需要「超出配置容量」的筛选与批量整理入口？
8. 物品在抽屉/挂衣格的占用是否应使用不同公式（挂衣是否按「件数」而非「组数」）？
9. 结构 JSON 的 `schema` 标识与迁移路径如何维护（新增字段是否必须向后兼容）？
10. 多家庭扩展后，容器/物品跨家庭复制（模板分享）是否需要独立契约？
11. 待归位容器在持久化层的约束：containers 的 CHECK 允许 `cell_id` 与 `parent_container_id` 同时为空，表示未删除的待归位容器；该状态只能由结构迁移、删除/恢复路径产生，应用层校验并写入迁移报告。
12. `parseCellKey` 的分隔符契约：`cab-` 前缀 + 8 位小写十六进制短 id + 冒号分隔的 `s<sectionId>`/`r<rowId>`/`c<slot>`；id 白名单 `[A-Za-z0-9_-]{1,16}` 且由结构编辑器生成、永不包含冒号，slot 为非负整数；任何不符返回 `null`。读路径不按位置序号猜测；活动格位与共享 `generateCells` 不一致由结构 apply 的 INV-CELL-2 断言拒绝（见 §4.3）。

## 12. 交叉引用

- 需求前提：[requirements-analysis.md](../requirements-analysis.md)；B/S 职责边界：[browser-server-architecture.md](../browser-server-architecture.md)；三端 Core 与壳层：[platform-architecture.md](../platform-architecture.md)
- 模型输入/摆放形态：见本文 §9.1；交互契约：[04-interaction-spec.md §2.4/§2.10/§2.12](../../design/04-interaction-spec.md)
- 持久化：[persistence.md](./persistence.md)；域模型：[domain-model.md](./domain-model.md)；API：[api.md](./api.md)
- 库存正交关系：[inventory-and-catalog.md](./inventory-and-catalog.md)；3D 场景与资产：[model-assets.md](./model-assets.md)
- 测试用例与属性测试：[testing-and-quality.md](./testing-and-quality.md)；失败模式：[edge-cases-and-failures.md](./edge-cases-and-failures.md)
- 异步任务：[jobs-and-events.md](./jobs-and-events.md)
