# Class: ContainerService

容器服务：格位内收纳盒的全生命周期。

## Constructors

### Constructor

```ts
new ContainerService(options: ContainerServiceOptions): ContainerService;
```

#### Parameters

##### options

[`ContainerServiceOptions`](../interfaces/ContainerServiceOptions.md)

UoW、标签创建端口与可注入时钟。

#### Returns

`ContainerService`

## Methods

### cellDetail()

```ts
cellDetail(scope: SpaceScope, cellKey: string): Promise<Record<string, unknown>>;
```

格位详情（格位 + 顶层容器）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cellKey

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### createInCell()

```ts
createInCell(
   scope: SpaceScope, 
   cellKey: string, 
   input: {
  capacityPoints?: number;
  color?: string | null;
  compartments?: Record<string, unknown>;
  kind: "box" | "basket" | "divider" | "stack";
  name: string;
  parentContainerId?: string | null;
  placement?: {
     column: number;
     layer: number;
     units: number;
  };
}, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

在格位内创建容器（同格位叠放槽唯一，冲突 CONFLICT）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cellKey

`string`

##### input

###### capacityPoints?

`number` = `...`

容量覆盖（件位，0–999；0 表示不配置）。

###### color?

`string` \| `null` = `...`

颜色标识（可空）。

###### compartments?

`Record`\<`string`, `unknown`\> = `...`

内部隔板视觉结构。

###### kind

`"box"` \| `"basket"` \| `"divider"` \| `"stack"` = `ContainerKind`

容器类型。

###### name

`string` = `...`

容器名称（1–40 字符）。

###### parentContainerId?

`string` \| `null` = `...`

父容器 id（可空；非空即嵌套一层）。

###### placement?

\{
  `column`: `number`;
  `layer`: `number`;
  `units`: `number`;
\} = `...`

叠放坐标（顶层容器可指定）。

###### placement.column

`number` = `...`

同层列序（≥0）。

###### placement.layer

`number` = `...`

层号（≥0）。

###### placement.units

`number` = `...`

横向占位单位（1–4）。

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### getDetail()

```ts
getDetail(scope: SpaceScope, containerId: string): Promise<Record<string, unknown>>;
```

读取容器详情（含子容器与物品摘要）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### list()

```ts
list(scope: SpaceScope, query: {
  cabinetId?: string;
  inbox?: boolean;
  trash?: boolean;
}): Promise<{
  items: Record<string, unknown>[];
}>;
```

容器列表（inbox/trash/cabinet 过滤；trash 路由层要求管理角色）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### query

###### cabinetId?

`string`

###### inbox?

`boolean`

###### trash?

`boolean`

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### listCellContainers()

```ts
listCellContainers(
   scope: SpaceScope, 
   cabinetId: string, 
   cellId: string
): Promise<ContainerListRow[]>;
```

内部：某格位全部容器（场景/位置树复用）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### cellId

`string`

#### Returns

`Promise`\<`ContainerListRow`[]\>

***

### listInCell()

```ts
listInCell(scope: SpaceScope, cellKey: string): Promise<{
  items: Record<string, unknown>[];
}>;
```

格位内容器列表。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cellKey

`string`

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### move()

```ts
move(
   scope: SpaceScope, 
   containerId: string, 
   input: {
  to:   | {
     cellKey: string;
   }
     | {
     inbox: true;
   };
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

容器整体移动（目标格位或待归位；内容物随之移动）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### input

###### to

  \| \{
  `cellKey`: `string`;
\}
  \| \{
  `inbox`: `true`;
\} = `...`

目标：格位或待归位。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### patch()

```ts
patch(
   scope: SpaceScope, 
   containerId: string, 
   input: {
  capacityPoints?: number | null;
  color?: string | null;
  compartments?: Record<string, unknown>;
  kind?: "box" | "basket" | "divider" | "stack";
  name?: string;
  sortOrder?: number;
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

更新容器属性（If-Match）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### input

###### capacityPoints?

`number` \| `null` = `...`

容量覆盖（可空；null 表示恢复默认）。

###### color?

`string` \| `null` = `...`

颜色（可空）。

###### compartments?

`Record`\<`string`, `unknown`\> = `...`

内部隔板视觉结构（整体替换）。

###### kind?

`"box"` \| `"basket"` \| `"divider"` \| `"stack"` = `...`

容器类型（可选；顶层盒与子盒均可修改）。

###### name?

`string` = `...`

名称（可选）。

###### sortOrder?

`number` = `...`

排序键（可选）。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### purge()

```ts
purge(
   scope: SpaceScope, 
   containerId: string, 
   meta: SpaceMeta
): Promise<void>;
```

彻底删除容器（管理；有子容器/物品引用时 409）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`void`\>

***

### remove()

```ts
remove(
   scope: SpaceScope, 
   containerId: string, 
   query: {
  strategy: "inbox" | "move_to_parent";
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

删除容器（总是软删；strategy 决定内容物去向）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### query

###### strategy

`"inbox"` \| `"move_to_parent"` = `...`

删除策略（默认上移父级）。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### reorderInCell()

```ts
reorderInCell(
   scope: SpaceScope, 
   cellKey: string, 
   input: {
  ids: string[];
}, 
   meta: SpaceMeta
): Promise<{
  items: Record<string, unknown>[];
}>;
```

格位内顶层容器整组重排（ids 必须恰为当前集合）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cellKey

`string`

##### input

###### ids

`string`[] = `...`

顶层容器 id 顺序（1–64 个）。

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### resolveItemPlacement()

```ts
resolveItemPlacement(scope: Pick<SpaceScope, "familyId">, target: {
  cellKey?: string;
  containerId?: string;
  inbox?: true;
}): Promise<{
  cabinetId: string | null;
  cellId: string | null;
  cellKey: string | null;
  containerId: string | null;
}>;
```

解析物品目标位置（供 items 模块通过端口调用，避免跨模块 SQL）。

#### Parameters

##### scope

`Pick`\<[`SpaceScope`](../interfaces/SpaceScope.md), `"familyId"`\>

家庭作用域。

##### target

目标（cellKey / containerId / inbox）。

###### cellKey?

`string`

###### containerId?

`string`

###### inbox?

`true`

#### Returns

`Promise`\<\{
  `cabinetId`: `string` \| `null`;
  `cellId`: `string` \| `null`;
  `cellKey`: `string` \| `null`;
  `containerId`: `string` \| `null`;
\}\>

规范化位置（含 cabinet/cell/container 与 cellKey）。

#### Throws

SpaceDomainError 目标格位/容器不存在（404）。

***

### restore()

```ts
restore(
   scope: SpaceScope, 
   containerId: string, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

恢复容器（回收站）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### setPlacement()

```ts
setPlacement(
   scope: SpaceScope, 
   containerId: string, 
   input: {
  column: number;
  layer: number;
  units: number;
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

更新叠放坐标（只改坐标，不校验容量；冲突 CONFLICT）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### containerId

`string`

##### input

###### column

`number` = `...`

同层列序（≥0）。

###### layer

`number` = `...`

层号（≥0，层号连续由服务端归一化校验）。

###### units

`number` = `...`

横向占位单位（1–4）。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>
