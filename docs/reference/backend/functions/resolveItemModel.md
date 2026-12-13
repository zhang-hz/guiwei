# Function: resolveItemModel()

```ts
function resolveItemModel(
   db: SqlExecutor, 
   binding: ItemModelBinding, 
   options?: ResolveItemModelOptions
): Promise<
  | ItemModelResolution
| undefined>;
```

解析物品模型绑定（只读；无 fallback）。

## Parameters

### db

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器（连接池或事务）。

### binding

[`ItemModelBinding`](../interfaces/ItemModelBinding.md)

绑定快照（家庭、模型 id、摘要/旧序号）。

### options?

[`ResolveItemModelOptions`](../interfaces/ResolveItemModelOptions.md) = `{}`

URL 生成器覆盖（测试注入）。

## Returns

`Promise`\<
  \| [`ItemModelResolution`](../interfaces/ItemModelResolution.md)
  \| `undefined`\>

解析结果；未绑定模型为 undefined（调用方保持 DTO `model=null`）。
