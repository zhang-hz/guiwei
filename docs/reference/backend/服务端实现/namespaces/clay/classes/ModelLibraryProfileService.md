# Class: ModelLibraryProfileService

RuntimeProfile 服务（无状态；每个命令自行开启事务）。

## Constructors

### Constructor

```ts
new ModelLibraryProfileService(deps: ModelLibraryServiceDeps): ModelLibraryProfileService;
```

#### Parameters

##### deps

[`ModelLibraryServiceDeps`](../interfaces/ModelLibraryServiceDeps.md)

事务边界、端口与时钟。

#### Returns

`ModelLibraryProfileService`

## Methods

### cutover()

```ts
cutover(context: CommandContext, input: {
  planDigest: string;
  revisionMappings: readonly {
     fromDigest: string;
     modelId: string;
     toDigest: string;
  }[];
  targetProfile: string;
}): Promise<{
  activeProfile: string;
  applied: boolean;
  migratedBindings: number;
}>;
```

RuntimeProfile 原子 cutover：切换当前 profile、当前指针与物品绑定（全成/全败）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

##### input

目标 profile、preflight 计划摘要与映射。

###### planDigest

`string`

###### revisionMappings

readonly \{
  `fromDigest`: `string`;
  `modelId`: `string`;
  `toDigest`: `string`;
\}[]

###### targetProfile

`string`

#### Returns

`Promise`\<\{
  `activeProfile`: `string`;
  `applied`: `boolean`;
  `migratedBindings`: `number`;
\}\>

切换结果；目标值等于当前值时 `applied=false`。

#### Throws

import('./errors.js').ModelLibraryError 409 计划过期、422 缺口、409 写锁占用。

***

### preflight()

```ts
preflight(context: CommandContext, targetProfile: string): Promise<{
  activeProfile: string;
  bindingCount: number;
  canApply: boolean;
  gaps: {
     detail: string;
     fromDigest?: string;
     itemId?: string;
     kind:   | "asset_missing"
        | "uncompilable"
        | "not_approved"
        | "binding_without_mapping";
     modelId?: string;
  }[];
  planDigest: string;
  revisionMappings: {
     fromDigest: string;
     modelId: string;
     toDigest: string;
  }[];
  targetProfile: string;
}>;
```

RuntimeProfile 升级 preflight（只读，不写表、不持久化映射）。

#### Parameters

##### context

[`CommandContext`](../interfaces/CommandContext.md)

命令上下文（管理员快照）。

##### targetProfile

`string`

目标 RuntimeProfile。

#### Returns

`Promise`\<\{
  `activeProfile`: `string`;
  `bindingCount`: `number`;
  `canApply`: `boolean`;
  `gaps`: \{
     `detail`: `string`;
     `fromDigest?`: `string`;
     `itemId?`: `string`;
     `kind`:   \| `"asset_missing"`
        \| `"uncompilable"`
        \| `"not_approved"`
        \| `"binding_without_mapping"`;
     `modelId?`: `string`;
  \}[];
  `planDigest`: `string`;
  `revisionMappings`: \{
     `fromDigest`: `string`;
     `modelId`: `string`;
     `toDigest`: `string`;
  \}[];
  `targetProfile`: `string`;
\}\>

升级计划视图。

#### Throws

import('./errors.js').ModelLibraryError 非管理员 403，状态未初始化 503。
