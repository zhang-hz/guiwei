# Class: ClayRevisionService

revision 服务。

## Constructors

### Constructor

```ts
new ClayRevisionService(options: ClayRevisionServiceOptions): ClayRevisionService;
```

#### Parameters

##### options

[`ClayRevisionServiceOptions`](../interfaces/ClayRevisionServiceOptions.md)

编译端口与 URL 生成器。

#### Returns

`ClayRevisionService`

## Methods

### assertAvailable()

```ts
assertAvailable(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<ClayRevisionRow>;
```

发布/回滚前置：revision 必须存在且 `status='available'`。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

##### revision

`number`

revision 号。

#### Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)\>

revision 行。

#### Throws

不存在或不可用（422 CLAY_REVISION_UNAVAILABLE）。

***

### createFromCompiled()

```ts
createFromCompiled(executor: SqlExecutor, input: ClayCreateCompiledRevisionInput): Promise<ClayCreateRevisionResult>;
```

落库已编译 revision（AI 修订单写者/去重/序号分配 + 审计）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

调用方事务执行器。

##### input

[`ClayCreateCompiledRevisionInput`](../interfaces/ClayCreateCompiledRevisionInput.md)

编译产物与来源信息；`currentJobId` 为正在写入的当前任务（单写者校验排除自身）。

#### Returns

`Promise`\<[`ClayCreateRevisionResult`](../interfaces/ClayCreateRevisionResult.md)\>

新 revision 或命中的重复 revision。

#### Throws

模型不存在/系统模型不可写/单写者冲突（另一活跃任务）/序号冲突。

***

### createFromSource()

```ts
createFromSource(executor: SqlExecutor, input: ClayCreateSourceRevisionInput): Promise<ClayCreateRevisionResult>;
```

从源码创建 revision：编译（失败不写行）→ 去重 → 不可变写入。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

调用方事务执行器。

##### input

[`ClayCreateSourceRevisionInput`](../interfaces/ClayCreateSourceRevisionInput.md)

源码/颜色/尺寸/来源等。

#### Returns

`Promise`\<[`ClayCreateRevisionResult`](../interfaces/ClayCreateRevisionResult.md)\>

新 revision 或命中的重复 revision。

#### Throws

source 超限/编译失败/门禁失败/系统模型不可写/预算越界。

***

### get()

```ts
get(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<{
  compileColor: string;
  compileDimsCm: [number, number, number];
  createdAt: string;
  generator: string | null;
  irHash: string;
  irUrl: string;
  origin: "system" | "ai_generated" | "human_edited";
  previewUrls: string[];
  revision: number;
  revisionHash: string;
  sourceHash: string;
  stats: {
     irBytes?: number;
     nodes: number;
     parts: number;
     sourceBytes?: number;
     triangles: number;
  };
  status: "deprecated" | "archived" | "processing" | "available";
  thumbUrl: string | null;
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: "standard";
     sandboxVersion: string;
  };
}>;
```

读取单个 revision 摘要。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

##### revision

`number`

revision 号。

#### Returns

`Promise`\<\{
  `compileColor`: `string`;
  `compileDimsCm`: \[`number`, `number`, `number`\];
  `createdAt`: `string`;
  `generator`: `string` \| `null`;
  `irHash`: `string`;
  `irUrl`: `string`;
  `origin`: `"system"` \| `"ai_generated"` \| `"human_edited"`;
  `previewUrls`: `string`[];
  `revision`: `number`;
  `revisionHash`: `string`;
  `sourceHash`: `string`;
  `stats`: \{
     `irBytes?`: `number`;
     `nodes`: `number`;
     `parts`: `number`;
     `sourceBytes?`: `number`;
     `triangles`: `number`;
  \};
  `status`: `"deprecated"` \| `"archived"` \| `"processing"` \| `"available"`;
  `thumbUrl`: `string` \| `null`;
  `versions`: \{
     `clayIrVersion`: `number`;
     `compilerVersion`: `string`;
     `kitVersion`: `string`;
     `qualityProfile`: `"standard"`;
     `sandboxVersion`: `string`;
  \};
\}\>

摘要；不存在时抛 404。

***

### getDocument()

```ts
getDocument(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<{
  ir: {
     format: "guiwei.clay.scene";
     kitVersion: string;
     palette: {
        accent: string;
        dark: string;
        glow: string;
        ink: string;
        light: string;
        paper: string;
        primary: string;
        rubber: string;
        secondary: string;
     };
     root: ClayGroupNode;
     units: "cm";
     version: 2;
  };
  paletteRemap: {
     amount?: number;
     compiledColor: string;
     key?: "paper" | "ink" | "light" | "dark" | "rubber" | "glow";
     kind: "primary" | "semantic";
  }[];
  stats: {
     irBytes?: number;
     nodes: number;
     parts: number;
     sourceBytes?: number;
     triangles: number;
  };
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: "standard";
     sandboxVersion: string;
  };
}>;
```

读取 revision 文档 DTO（IR + paletteRemap + 版本 + 统计；不含 source）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

##### revision

`number`

revision 号。

#### Returns

`Promise`\<\{
  `ir`: \{
     `format`: `"guiwei.clay.scene"`;
     `kitVersion`: `string`;
     `palette`: \{
        `accent`: `string`;
        `dark`: `string`;
        `glow`: `string`;
        `ink`: `string`;
        `light`: `string`;
        `paper`: `string`;
        `primary`: `string`;
        `rubber`: `string`;
        `secondary`: `string`;
     \};
     `root`: `ClayGroupNode`;
     `units`: `"cm"`;
     `version`: `2`;
  \};
  `paletteRemap`: \{
     `amount?`: `number`;
     `compiledColor`: `string`;
     `key?`: `"paper"` \| `"ink"` \| `"light"` \| `"dark"` \| `"rubber"` \| `"glow"`;
     `kind`: `"primary"` \| `"semantic"`;
  \}[];
  `stats`: \{
     `irBytes?`: `number`;
     `nodes`: `number`;
     `parts`: `number`;
     `sourceBytes?`: `number`;
     `triangles`: `number`;
  \};
  `versions`: \{
     `clayIrVersion`: `number`;
     `compilerVersion`: `string`;
     `kitVersion`: `string`;
     `qualityProfile`: `"standard"`;
     `sandboxVersion`: `string`;
  \};
\}\>

渲染文档。

***

### getIr()

```ts
getIr(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<{
  format: "guiwei.clay.scene";
  kitVersion: string;
  palette: {
     accent: string;
     dark: string;
     glow: string;
     ink: string;
     light: string;
     paper: string;
     primary: string;
     rubber: string;
     secondary: string;
  };
  root: ClayGroupNode;
  units: "cm";
  version: 2;
}>;
```

读取完整 Clay IR（运行面内容）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

##### revision

`number`

revision 号。

#### Returns

`Promise`\<\{
  `format`: `"guiwei.clay.scene"`;
  `kitVersion`: `string`;
  `palette`: \{
     `accent`: `string`;
     `dark`: `string`;
     `glow`: `string`;
     `ink`: `string`;
     `light`: `string`;
     `paper`: `string`;
     `primary`: `string`;
     `rubber`: `string`;
     `secondary`: `string`;
  \};
  `root`: `ClayGroupNode`;
  `units`: `"cm"`;
  `version`: `2`;
\}\>

通过 schema 校验的 IR。

***

### getMany()

```ts
getMany(executor: SqlExecutor, keys: readonly {
  modelId: string;
  revision: number;
}[]): Promise<ClayRevisionRow[]>;
```

批量补齐列表当前 revision（键查询）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### keys

readonly \{
  `modelId`: `string`;
  `revision`: `number`;
\}[]

`(modelId, revision)` 键列表。

#### Returns

`Promise`\<[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)[]\>

revision 行列表。

***

### getSource()

```ts
getSource(
   executor: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<{
  source: string;
  sourceHash: string;
}>;
```

读取源码（管理端审计/编辑；普通成员端点不得下发）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

##### revision

`number`

revision 号。

#### Returns

`Promise`\<\{
  `source`: `string`;
  `sourceHash`: `string`;
\}\>

规范化源码与 sourceHash。

***

### list()

```ts
list(executor: SqlExecutor, modelId: string): Promise<{
  compileColor: string;
  compileDimsCm: [number, number, number];
  createdAt: string;
  generator: string | null;
  irHash: string;
  irUrl: string;
  origin: "system" | "ai_generated" | "human_edited";
  previewUrls: string[];
  revision: number;
  revisionHash: string;
  sourceHash: string;
  stats: {
     irBytes?: number;
     nodes: number;
     parts: number;
     sourceBytes?: number;
     triangles: number;
  };
  status: "deprecated" | "archived" | "processing" | "available";
  thumbUrl: string | null;
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: "standard";
     sandboxVersion: string;
  };
}[]>;
```

读取 revision 列表（新→旧）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务/池执行器。

##### modelId

`string`

模型 id。

#### Returns

`Promise`\<\{
  `compileColor`: `string`;
  `compileDimsCm`: \[`number`, `number`, `number`\];
  `createdAt`: `string`;
  `generator`: `string` \| `null`;
  `irHash`: `string`;
  `irUrl`: `string`;
  `origin`: `"system"` \| `"ai_generated"` \| `"human_edited"`;
  `previewUrls`: `string`[];
  `revision`: `number`;
  `revisionHash`: `string`;
  `sourceHash`: `string`;
  `stats`: \{
     `irBytes?`: `number`;
     `nodes`: `number`;
     `parts`: `number`;
     `sourceBytes?`: `number`;
     `triangles`: `number`;
  \};
  `status`: `"deprecated"` \| `"archived"` \| `"processing"` \| `"available"`;
  `thumbUrl`: `string` \| `null`;
  `versions`: \{
     `clayIrVersion`: `number`;
     `compilerVersion`: `string`;
     `kitVersion`: `string`;
     `qualityProfile`: `"standard"`;
     `sandboxVersion`: `string`;
  \};
\}[]\>

revision 摘要数组。
