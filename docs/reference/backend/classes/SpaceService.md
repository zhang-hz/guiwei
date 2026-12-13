# Class: SpaceService

空间服务：房间、柜体与结构迁移。

## Constructors

### Constructor

```ts
new SpaceService(options: SpaceServiceOptions): SpaceService;
```

#### Parameters

##### options

[`SpaceServiceOptions`](../interfaces/SpaceServiceOptions.md)

UoW 与可注入时钟。

#### Returns

`SpaceService`

## Methods

### applyStructure()

```ts
applyStructure(
   scope: SpaceScope, 
   cabinetId: string, 
   structure: {
  dimsCm: {
     d: number;
     h: number;
     w: number;
  };
  doors: {
     count: number;
     handle: "edge" | "none" | "bar" | "knob";
     openAngleDeg?: number;
     type: "none" | "hinged" | "sliding";
  };
  generatorVersion: number;
  material: {
     carcass: "cream" | "oak" | "walnut" | "ash";
     front: "cream" | "oak" | "walnut" | "ash";
     handle: "none" | "metal" | "wood";
  };
  options: {
     showBackPanel: boolean;
     skirtingCm: number;
  };
  schema: "guiwei.cabinet/2";
  sections: {
     id: string;
     rows: {
        capacity?: number;
        heightRatio: number;
        id: string;
        kind: "shelf" | "drawer" | "hanging";
        slots: number;
     }[];
     widthRatio: number;
  }[];
  template:   | "custom"
     | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack";
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<Record<string, unknown>>;
```

结构 apply（If-Match + 幂等；事务内迁移物品/容器并写修订）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### structure

###### dimsCm

\{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\} = `...`

物理尺寸（cm）：宽 w、高 h、深 d。

###### dimsCm.d

`number` = `...`

深（cm，15–100，1 位小数）。

###### dimsCm.h

`number` = `...`

高（cm，30–300，1 位小数）。

###### dimsCm.w

`number` = `...`

宽（cm，30–300，1 位小数）。

###### doors

\{
  `count`: `number`;
  `handle`: `"edge"` \| `"none"` \| `"bar"` \| `"knob"`;
  `openAngleDeg?`: `number`;
  `type`: `"none"` \| `"hinged"` \| `"sliding"`;
\} = `CabinetDoors`

门型。

###### doors.count

`number` = `...`

门扇数（1–4）。

###### doors.handle

`"edge"` \| `"none"` \| `"bar"` \| `"knob"` = `...`

把手样式；缺省 `edge`（隐藏边拉手）。

###### doors.openAngleDeg?

`number` = `...`

平开门开启角度（60–120 度，仅渲染使用）。

###### doors.type

`"none"` \| `"hinged"` \| `"sliding"` = `...`

门型：无门 / 平开 / 推拉。

###### generatorVersion

`number` = `...`

结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。

###### material

\{
  `carcass`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `front`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `handle`: `"none"` \| `"metal"` \| `"wood"`;
\} = `CabinetMaterial`

材质。

###### material.carcass

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

柜体饰面。

###### material.front

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

门板饰面。

###### material.handle

`"none"` \| `"metal"` \| `"wood"` = `...`

把手材质。

###### options

\{
  `showBackPanel`: `boolean`;
  `skirtingCm`: `number`;
\} = `...`

渲染选项；缺省值由 schema 补齐。

###### options.showBackPanel

`boolean` = `...`

是否显示背板。

###### options.skirtingCm

`number` = `...`

踢脚线高度（cm，0–20）。

###### schema

`"guiwei.cabinet/2"` = `...`

结构契约标识；固定为 CABINET\_STRUCTURE\_SCHEMA。

###### sections

\{
  `id`: `string`;
  `rows`: \{
     `capacity?`: `number`;
     `heightRatio`: `number`;
     `id`: `string`;
     `kind`: `"shelf"` \| `"drawer"` \| `"hanging"`;
     `slots`: `number`;
  \}[];
  `widthRatio`: `number`;
\}[] = `...`

横向分区（1–4 个）。

###### template

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"` = `CabinetTemplate`

柜体模板；只影响新建默认结构，不构成校验豁免。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### copyCabinet()

```ts
copyCabinet(
   scope: SpaceScope, 
   cabinetId: string, 
   name: string | undefined, 
   meta: SpaceMeta
): Promise<{
  cabinet: Record<string, unknown>;
}>;
```

复制柜体（只复制结构与属性，不复制容器/物品）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### name

`string` \| `undefined`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `cabinet`: `Record`\<`string`, `unknown`\>;
\}\>

***

### createCabinet()

```ts
createCabinet(
   scope: SpaceScope, 
   input: {
  coverFileId?: string | null;
  name: string;
  note?: string | null;
  roomId: string;
  sortOrder?: number;
  structure?: {
     dimsCm: {
        d: number;
        h: number;
        w: number;
     };
     doors: {
        count: number;
        handle: "edge" | "none" | "bar" | "knob";
        openAngleDeg?: number;
        type: "none" | "hinged" | "sliding";
     };
     generatorVersion: number;
     material: {
        carcass: "cream" | "oak" | "walnut" | "ash";
        front: "cream" | "oak" | "walnut" | "ash";
        handle: "none" | "metal" | "wood";
     };
     options: {
        showBackPanel: boolean;
        skirtingCm: number;
     };
     schema: "guiwei.cabinet/2";
     sections: {
        id: string;
        rows: {
           capacity?: number;
           heightRatio: number;
           id: string;
           kind: "shelf" | "drawer" | "hanging";
           slots: number;
        }[];
        widthRatio: number;
     }[];
     template:   | "custom"
        | "wardrobe"
        | "drawer_unit"
        | "wall_cabinet"
        | "bookshelf"
        | "shoe_rack";
  };
  template:   | "custom"
     | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack";
}, 
   meta: SpaceMeta
): Promise<{
  cabinet: Record<string, unknown>;
}>;
```

创建柜体（物化格位；structure 缺省按模板生成）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### input

###### coverFileId?

`string` \| `null` = `...`

封面文件 id（可空）。

###### name

`string` = `...`

柜体名称（1–40 字符）。

###### note?

`string` \| `null` = `...`

备注（≤2000 字符，可空）。

###### roomId

`string` = `...`

所属房间 id。

###### sortOrder?

`number` = `...`

排序键。

###### structure?

\{
  `dimsCm`: \{
     `d`: `number`;
     `h`: `number`;
     `w`: `number`;
  \};
  `doors`: \{
     `count`: `number`;
     `handle`: `"edge"` \| `"none"` \| `"bar"` \| `"knob"`;
     `openAngleDeg?`: `number`;
     `type`: `"none"` \| `"hinged"` \| `"sliding"`;
  \};
  `generatorVersion`: `number`;
  `material`: \{
     `carcass`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
     `front`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
     `handle`: `"none"` \| `"metal"` \| `"wood"`;
  \};
  `options`: \{
     `showBackPanel`: `boolean`;
     `skirtingCm`: `number`;
  \};
  `schema`: `"guiwei.cabinet/2"`;
  `sections`: \{
     `id`: `string`;
     `rows`: \{
        `capacity?`: `number`;
        `heightRatio`: `number`;
        `id`: `string`;
        `kind`: `"shelf"` \| `"drawer"` \| `"hanging"`;
        `slots`: `number`;
     \}[];
     `widthRatio`: `number`;
  \}[];
  `template`:   \| `"custom"`
     \| `"wardrobe"`
     \| `"drawer_unit"`
     \| `"wall_cabinet"`
     \| `"bookshelf"`
     \| `"shoe_rack"`;
\} = `...`

可选结构（缺省按模板生成）。

###### structure.dimsCm

\{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\} = `...`

物理尺寸（cm）：宽 w、高 h、深 d。

###### structure.dimsCm.d

`number` = `...`

深（cm，15–100，1 位小数）。

###### structure.dimsCm.h

`number` = `...`

高（cm，30–300，1 位小数）。

###### structure.dimsCm.w

`number` = `...`

宽（cm，30–300，1 位小数）。

###### structure.doors

\{
  `count`: `number`;
  `handle`: `"edge"` \| `"none"` \| `"bar"` \| `"knob"`;
  `openAngleDeg?`: `number`;
  `type`: `"none"` \| `"hinged"` \| `"sliding"`;
\} = `CabinetDoors`

门型。

###### structure.doors.count

`number` = `...`

门扇数（1–4）。

###### structure.doors.handle

`"edge"` \| `"none"` \| `"bar"` \| `"knob"` = `...`

把手样式；缺省 `edge`（隐藏边拉手）。

###### structure.doors.openAngleDeg?

`number` = `...`

平开门开启角度（60–120 度，仅渲染使用）。

###### structure.doors.type

`"none"` \| `"hinged"` \| `"sliding"` = `...`

门型：无门 / 平开 / 推拉。

###### structure.generatorVersion

`number` = `...`

结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。

###### structure.material

\{
  `carcass`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `front`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `handle`: `"none"` \| `"metal"` \| `"wood"`;
\} = `CabinetMaterial`

材质。

###### structure.material.carcass

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

柜体饰面。

###### structure.material.front

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

门板饰面。

###### structure.material.handle

`"none"` \| `"metal"` \| `"wood"` = `...`

把手材质。

###### structure.options

\{
  `showBackPanel`: `boolean`;
  `skirtingCm`: `number`;
\} = `...`

渲染选项；缺省值由 schema 补齐。

###### structure.options.showBackPanel

`boolean` = `...`

是否显示背板。

###### structure.options.skirtingCm

`number` = `...`

踢脚线高度（cm，0–20）。

###### structure.schema

`"guiwei.cabinet/2"` = `...`

结构契约标识；固定为 CABINET\_STRUCTURE\_SCHEMA。

###### structure.sections

\{
  `id`: `string`;
  `rows`: \{
     `capacity?`: `number`;
     `heightRatio`: `number`;
     `id`: `string`;
     `kind`: `"shelf"` \| `"drawer"` \| `"hanging"`;
     `slots`: `number`;
  \}[];
  `widthRatio`: `number`;
\}[] = `...`

横向分区（1–4 个）。

###### structure.template

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"` = `CabinetTemplate`

柜体模板；只影响新建默认结构，不构成校验豁免。

###### template

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"` = `CabinetTemplate`

柜体模板。

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `cabinet`: `Record`\<`string`, `unknown`\>;
\}\>

***

### createRoom()

```ts
createRoom(
   scope: SpaceScope, 
   input: {
  color?: string | null;
  coverFileId?: string | null;
  icon?: string | null;
  name: string;
  note?: string | null;
  sortOrder?: number;
}, 
   meta: SpaceMeta
): Promise<{
  room: Record<string, unknown>;
}>;
```

创建房间。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### input

###### color?

`string` \| `null` = `...`

颜色标识（≤20 字符，可空）。

###### coverFileId?

`string` \| `null` = `...`

封面文件 id（可空）。

###### icon?

`string` \| `null` = `...`

图标标识（≤40 字符，可空）。

###### name

`string` = `...`

房间名称（1–40 字符）。

###### note?

`string` \| `null` = `...`

备注（≤1000 字符，可空）。

###### sortOrder?

`number` = `...`

排序键（越小越靠前）。

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `room`: `Record`\<`string`, `unknown`\>;
\}\>

***

### deleteCabinet()

```ts
deleteCabinet(
   scope: SpaceScope, 
   cabinetId: string, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<{
  deletedCabinetId: string;
  movedContainers: number;
  movedItems: number;
  version: number;
}>;
```

删除柜体（strategy=inbox：内容物进入待归位；软删进入回收站）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `deletedCabinetId`: `string`;
  `movedContainers`: `number`;
  `movedItems`: `number`;
  `version`: `number`;
\}\>

***

### deleteRoom()

```ts
deleteRoom(
   scope: SpaceScope, 
   roomId: string, 
   meta: SpaceMeta
): Promise<void>;
```

删除房间（要求为空）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### roomId

`string`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<`void`\>

***

### getCabinet()

```ts
getCabinet(scope: SpaceScope, cabinetId: string): Promise<{
  cabinet: Record<string, unknown>;
}>;
```

读取柜体。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

#### Returns

`Promise`\<\{
  `cabinet`: `Record`\<`string`, `unknown`\>;
\}\>

***

### listCabinets()

```ts
listCabinets(scope: SpaceScope, query: {
  roomId?: string;
  trash?: boolean;
}): Promise<{
  items: Record<string, unknown>[];
}>;
```

柜体列表。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### query

###### roomId?

`string`

###### trash?

`boolean`

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### listRevisions()

```ts
listRevisions(scope: SpaceScope, cabinetId: string): Promise<{
  items: Record<string, unknown>[];
}>;
```

结构修订列表。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### listRooms()

```ts
listRooms(scope: SpaceScope): Promise<{
  items: Record<string, unknown>[];
}>;
```

房间列表。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### patchCabinet()

```ts
patchCabinet(
   scope: SpaceScope, 
   cabinetId: string, 
   input: {
  coverFileId?: string | null;
  name?: string;
  note?: string | null;
  roomId?: string;
  sortOrder?: number;
  template?:   | "custom"
     | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack";
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<{
  cabinet: Record<string, unknown>;
}>;
```

更新柜体属性（If-Match 必填；结构走 validate/apply）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### input

###### coverFileId?

`string` \| `null` = `...`

封面文件 id（可空）。

###### name?

`string` = `...`

柜体名称（可选）。

###### note?

`string` \| `null` = `...`

备注（可空）。

###### roomId?

`string` = `...`

移动到其他房间。

###### sortOrder?

`number` = `...`

排序键（可选）。

###### template?

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"` = `...`

模板（只影响后续默认结构，不改变既有结构）。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `cabinet`: `Record`\<`string`, `unknown`\>;
\}\>

***

### patchRoom()

```ts
patchRoom(
   scope: SpaceScope, 
   roomId: string, 
   input: {
  color?: string | null;
  coverFileId?: string | null;
  icon?: string | null;
  name?: string;
  note?: string | null;
  sortOrder?: number;
}, 
   expectedVersion: number, 
   meta: SpaceMeta
): Promise<{
  room: Record<string, unknown>;
}>;
```

更新房间（If-Match 必填）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### roomId

`string`

##### input

###### color?

`string` \| `null` = `...`

颜色标识（≤20 字符，可空）。

###### coverFileId?

`string` \| `null` = `...`

封面文件 id（可空）。

###### icon?

`string` \| `null` = `...`

图标标识（≤40 字符，可空）。

###### name?

`string` = `...`

房间名称（1–40 字符）。

###### note?

`string` \| `null` = `...`

备注（≤1000 字符，可空）。

###### sortOrder?

`number` = `...`

排序键（越小越靠前）。

##### expectedVersion

`number`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `room`: `Record`\<`string`, `unknown`\>;
\}\>

***

### reorderRooms()

```ts
reorderRooms(
   scope: SpaceScope, 
   ids: readonly string[], 
   meta: SpaceMeta
): Promise<{
  items: Record<string, unknown>[];
}>;
```

房间整组重排（ids 必须覆盖全部未删除房间）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### ids

readonly `string`[]

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `items`: `Record`\<`string`, `unknown`\>[];
\}\>

***

### requireCabinet()

```ts
requireCabinet(scope: SpaceScope, cabinetId: string): Promise<CabinetRow>;
```

内部：按 id 取柜体（场景/容器服务复用）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

#### Returns

`Promise`\<`CabinetRow`\>

***

### restoreCabinet()

```ts
restoreCabinet(
   scope: SpaceScope, 
   cabinetId: string, 
   meta: SpaceMeta
): Promise<{
  cabinet: Record<string, unknown>;
  itemsToReposition: number;
}>;
```

恢复柜体（回收站）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### meta

[`SpaceMeta`](../interfaces/SpaceMeta.md)

#### Returns

`Promise`\<\{
  `cabinet`: `Record`\<`string`, `unknown`\>;
  `itemsToReposition`: `number`;
\}\>

***

### validateStructure()

```ts
validateStructure(
   scope: SpaceScope, 
   cabinetId: string, 
   structure: {
  dimsCm: {
     d: number;
     h: number;
     w: number;
  };
  doors: {
     count: number;
     handle: "edge" | "none" | "bar" | "knob";
     openAngleDeg?: number;
     type: "none" | "hinged" | "sliding";
  };
  generatorVersion: number;
  material: {
     carcass: "cream" | "oak" | "walnut" | "ash";
     front: "cream" | "oak" | "walnut" | "ash";
     handle: "none" | "metal" | "wood";
  };
  options: {
     showBackPanel: boolean;
     skirtingCm: number;
  };
  schema: "guiwei.cabinet/2";
  sections: {
     id: string;
     rows: {
        capacity?: number;
        heightRatio: number;
        id: string;
        kind: "shelf" | "drawer" | "hanging";
        slots: number;
     }[];
     widthRatio: number;
  }[];
  template:   | "custom"
     | "wardrobe"
     | "drawer_unit"
     | "wall_cabinet"
     | "bookshelf"
     | "shoe_rack";
}, 
   requestedVersion: number
): Promise<Record<string, unknown>>;
```

结构 validate（无副作用；返回迁移影响与软警告）。

#### Parameters

##### scope

[`SpaceScope`](../interfaces/SpaceScope.md)

##### cabinetId

`string`

##### structure

###### dimsCm

\{
  `d`: `number`;
  `h`: `number`;
  `w`: `number`;
\} = `...`

物理尺寸（cm）：宽 w、高 h、深 d。

###### dimsCm.d

`number` = `...`

深（cm，15–100，1 位小数）。

###### dimsCm.h

`number` = `...`

高（cm，30–300，1 位小数）。

###### dimsCm.w

`number` = `...`

宽（cm，30–300，1 位小数）。

###### doors

\{
  `count`: `number`;
  `handle`: `"edge"` \| `"none"` \| `"bar"` \| `"knob"`;
  `openAngleDeg?`: `number`;
  `type`: `"none"` \| `"hinged"` \| `"sliding"`;
\} = `CabinetDoors`

门型。

###### doors.count

`number` = `...`

门扇数（1–4）。

###### doors.handle

`"edge"` \| `"none"` \| `"bar"` \| `"knob"` = `...`

把手样式；缺省 `edge`（隐藏边拉手）。

###### doors.openAngleDeg?

`number` = `...`

平开门开启角度（60–120 度，仅渲染使用）。

###### doors.type

`"none"` \| `"hinged"` \| `"sliding"` = `...`

门型：无门 / 平开 / 推拉。

###### generatorVersion

`number` = `...`

结构生成器语义版本；生成算法变更时递增，服务端 `generator_version` 是其镜像列。

###### material

\{
  `carcass`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `front`: `"cream"` \| `"oak"` \| `"walnut"` \| `"ash"`;
  `handle`: `"none"` \| `"metal"` \| `"wood"`;
\} = `CabinetMaterial`

材质。

###### material.carcass

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

柜体饰面。

###### material.front

`"cream"` \| `"oak"` \| `"walnut"` \| `"ash"` = `...`

门板饰面。

###### material.handle

`"none"` \| `"metal"` \| `"wood"` = `...`

把手材质。

###### options

\{
  `showBackPanel`: `boolean`;
  `skirtingCm`: `number`;
\} = `...`

渲染选项；缺省值由 schema 补齐。

###### options.showBackPanel

`boolean` = `...`

是否显示背板。

###### options.skirtingCm

`number` = `...`

踢脚线高度（cm，0–20）。

###### schema

`"guiwei.cabinet/2"` = `...`

结构契约标识；固定为 CABINET\_STRUCTURE\_SCHEMA。

###### sections

\{
  `id`: `string`;
  `rows`: \{
     `capacity?`: `number`;
     `heightRatio`: `number`;
     `id`: `string`;
     `kind`: `"shelf"` \| `"drawer"` \| `"hanging"`;
     `slots`: `number`;
  \}[];
  `widthRatio`: `number`;
\}[] = `...`

横向分区（1–4 个）。

###### template

  \| `"custom"`
  \| `"wardrobe"`
  \| `"drawer_unit"`
  \| `"wall_cabinet"`
  \| `"bookshelf"`
  \| `"shoe_rack"` = `CabinetTemplate`

柜体模板；只影响新建默认结构，不构成校验豁免。

##### requestedVersion

`number`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>
