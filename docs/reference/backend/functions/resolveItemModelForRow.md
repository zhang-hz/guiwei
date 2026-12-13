# Function: resolveItemModelForRow()

```ts
function resolveItemModelForRow(
   db: SqlExecutor, 
   familyId: string, 
   row: {
  model_id: string | null;
  model_revision: number | null;
  model_revision_digest: string | null;
}, 
   options?: ResolveItemModelOptions
): Promise<
  | ItemModelResolution
| undefined>;
```

按物品行解析模型（未绑定时返回 undefined）。

## Parameters

### db

[`SqlExecutor`](../interfaces/SqlExecutor.md)

执行器。

### familyId

`string`

物品所属家庭。

### row

含绑定字段的物品行。

#### model_id

`string` \| `null`

#### model_revision

`number` \| `null`

#### model_revision_digest

`string` \| `null`

### options?

[`ResolveItemModelOptions`](../interfaces/ResolveItemModelOptions.md) = `{}`

URL 生成器覆盖（测试注入）。

## Returns

`Promise`\<
  \| [`ItemModelResolution`](../interfaces/ItemModelResolution.md)
  \| `undefined`\>

已绑定时为解析结果；未绑定为 undefined。
