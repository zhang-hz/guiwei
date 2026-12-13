# Interface: ItemModelBindingPort

绑定端口实现接口（结构化，避免 items → clay 的反向类型依赖）。

## Methods

### assertBindable()

```ts
assertBindable(executor: SqlExecutor, input: {
  contentDigest: string;
  familyId: string | null;
  itemId: string;
  modelId: string;
}): Promise<void>;
```

校验物品可绑定到该 revision（与绑定写同一事务）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### input

###### contentDigest

`string`

###### familyId

`string` \| `null`

###### itemId

`string`

###### modelId

`string`

#### Returns

`Promise`\<`void`\>

***

### bind()

```ts
bind(executor: SqlExecutor, input: {
  actorId: string;
  contentDigest: string;
  expectedVersion?: number;
  familyId: string | null;
  instance: Readonly<Record<string, unknown>> | null;
  itemId: string;
  modelId: string;
}): Promise<void>;
```

在调用方事务内切换绑定并写入实例参数。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

调用方事务执行器。

##### input

绑定字段；`expectedVersion` 提供时按物品版本做 CAS（不匹配抛 CONFLICT），
  未提供时用于模型库预览确认（版本前置由模型库命令持有）。

###### actorId

`string`

###### contentDigest

`string`

###### expectedVersion?

`number`

###### familyId

`string` \| `null`

###### instance

`Readonly`\<`Record`\<`string`, `unknown`\>\> \| `null`

###### itemId

`string`

###### modelId

`string`

#### Returns

`Promise`\<`void`\>

***

### clear()

```ts
clear(executor: SqlExecutor, input: {
  actorId: string;
  expectedVersion: number;
  familyId: string;
  itemId: string;
}): Promise<void>;
```

清除物品模型绑定（解绑；不删除物品）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

调用方事务执行器。

##### input

物品/家庭/执行者与可选版本前置。

###### actorId

`string`

###### expectedVersion

`number`

###### familyId

`string`

###### itemId

`string`

#### Returns

`Promise`\<`void`\>

#### Throws

[ItemBindingError](../classes/ItemBindingError.md) 物品不存在/跨家庭（404）或版本不匹配（409）。

***

### countBindings()

```ts
countBindings(executor: SqlExecutor, modelId: string): Promise<number>;
```

统计指向模型的物品绑定数。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### modelId

`string`

#### Returns

`Promise`\<`number`\>

***

### listBindings()

```ts
listBindings(
   executor: SqlExecutor, 
   modelId: string, 
   limit: number
): Promise<readonly {
  boundDigest: string | null;
  itemId: string;
}[]>;
```

读取绑定清单（删除守卫与健康视图；最多 `limit` 条）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

##### modelId

`string`

##### limit

`number`

#### Returns

`Promise`\<readonly \{
  `boundDigest`: `string` \| `null`;
  `itemId`: `string`;
\}[]\>

***

### listBoundRevisions()

```ts
listBoundRevisions(executor: SqlExecutor, limit: number): Promise<readonly {
  boundDigest: string | null;
  familyId: string | null;
  itemId: string;
  modelId: string;
}[]>;
```

列出全部物品绑定指向的 revision（RuntimeProfile preflight 枚举被引用 revision）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

调用方事务执行器。

##### limit

`number`

最多返回条数（≥1）；调用方按超出上限报缺口，不做静默截断。

#### Returns

`Promise`\<readonly \{
  `boundDigest`: `string` \| `null`;
  `familyId`: `string` \| `null`;
  `itemId`: `string`;
  `modelId`: `string`;
\}[]\>

绑定清单；旧序号绑定经迁移桥推导摘要，推导不到时 `boundDigest` 为 null。

***

### migrateRevisionMappings()

```ts
migrateRevisionMappings(executor: SqlExecutor, input: {
  mappings: readonly {
     fromDigest: string;
     modelId: string;
     toDigest: string;
  }[];
}): Promise<number>;
```

RuntimeProfile cutover：把命中映射的绑定从 `fromDigest` 切到 `toDigest`（保留实例参数）。

#### Parameters

##### executor

[`SqlExecutor`](SqlExecutor.md)

调用方事务执行器。

##### input

映射清单；同一模型同一原摘要只迁移一次。

###### mappings

readonly \{
  `fromDigest`: `string`;
  `modelId`: `string`;
  `toDigest`: `string`;
\}[]

#### Returns

`Promise`\<`number`\>

实际迁移的绑定数。
