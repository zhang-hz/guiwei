# Interface: ModelBindingPort

物品绑定端口（物品域实现）。

约束：绑定写入必须在本命令事务内执行；可见性/内容不可用统一 404/409；不得跨家庭。

## Methods

### assertBindable()

```ts
assertBindable(executor: ModelLibrarySqlExecutor, input: {
  contentDigest: string;
  familyId: string | null;
  itemId: string;
  modelId: string;
}): Promise<void>;
```

校验物品可绑定到该 revision（存在、可写、可编辑；与绑定写在同一事务）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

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
bind(executor: ModelLibrarySqlExecutor, input: {
  actorId: string;
  contentDigest: string;
  familyId: string | null;
  instance: Readonly<Record<string, unknown>> | null;
  itemId: string;
  modelId: string;
}): Promise<void>;
```

在调用方事务内把物品绑定切换到 revision，并写入实例参数。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### input

###### actorId

`string`

###### contentDigest

`string`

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

实际写入的物品 id。

#### Throws

绑定物理列尚未支持新摘要时由实现 fail-closed（NOT_READY），不得静默降级。

***

### countBindings()

```ts
countBindings(executor: ModelLibrarySqlExecutor, modelId: string): Promise<number>;
```

统计指向模型的物品绑定数（删除守卫）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

##### modelId

`string`

#### Returns

`Promise`\<`number`\>

***

### listBindings()

```ts
listBindings(
   executor: ModelLibrarySqlExecutor, 
   modelId: string, 
   limit: number
): Promise<readonly {
  boundDigest: string | null;
  itemId: string;
}[]>;
```

读取绑定清单（删除守卫与健康视图）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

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
listBoundRevisions(executor: ModelLibrarySqlExecutor, limit: number): Promise<readonly {
  boundDigest: string | null;
  familyId: string | null;
  itemId: string;
  modelId: string;
}[]>;
```

列出全部物品绑定指向的 revision（RuntimeProfile preflight 枚举被引用 revision）。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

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
migrateRevisionMappings(executor: ModelLibrarySqlExecutor, input: {
  mappings: readonly {
     fromDigest: string;
     modelId: string;
     toDigest: string;
  }[];
}): Promise<number>;
```

RuntimeProfile cutover：在调用方事务内把所有命中映射的绑定从 `fromDigest` 切到 `toDigest`。

#### Parameters

##### executor

[`ModelLibrarySqlExecutor`](ModelLibrarySqlExecutor.md)

调用方事务执行器。

##### input

映射清单；映射按模型/摘要去重后执行，保留物品原实例参数与 `updated_by`。

###### mappings

readonly \{
  `fromDigest`: `string`;
  `modelId`: `string`;
  `toDigest`: `string`;
\}[]

#### Returns

`Promise`\<`number`\>

实际迁移的绑定数。

#### Throws

端口实现遇到不可迁移行时抛错，由调用方整体回滚。
