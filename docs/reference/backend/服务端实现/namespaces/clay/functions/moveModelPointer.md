# Function: moveModelPointer()

```ts
function moveModelPointer(executor: ModelLibrarySqlExecutor, input: {
  contentDigest: string;
  expectedVersion: number;
  modelId: string;
  now: Date;
  publishedBy: string;
}): Promise<ModelRow | null>;
```

移动当前发布指针（乐观锁；同 revision 重复发布是调用方判定后的 no-op）。

## Parameters

### executor

[`ModelLibrarySqlExecutor`](../interfaces/ModelLibrarySqlExecutor.md)

事务执行器。

### input

模型 id、期望版本、目标 revision 摘要、发布者与时间。

#### contentDigest

`string`

#### expectedVersion

`number`

#### modelId

`string`

#### now

`Date`

#### publishedBy

`string`

## Returns

`Promise`\<[`ModelRow`](../interfaces/ModelRow.md) \| `null`\>

更新后的模型行；版本不匹配返回 null。
