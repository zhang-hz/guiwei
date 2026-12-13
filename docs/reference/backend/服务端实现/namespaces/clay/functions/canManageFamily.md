# Function: canManageFamily()

```ts
function canManageFamily(actor: ModelLibraryActor, model: Pick<ModelRow, "scope" | "family_id">): boolean;
```

判断执行者能否管理家庭作用域模型。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"scope"` \| `"family_id"`\>

模型行（只需 scope/family_id）。

## Returns

`boolean`

家庭匹配且角色可写时返回 true。
