# Function: canManage()

```ts
function canManage(actor: ModelLibraryActor, model: Pick<ModelRow, "scope" | "family_id">): boolean;
```

判断执行者能否管理模型（系统或家庭）。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"scope"` \| `"family_id"`\>

模型行。

## Returns

`boolean`

可管理返回 true。
