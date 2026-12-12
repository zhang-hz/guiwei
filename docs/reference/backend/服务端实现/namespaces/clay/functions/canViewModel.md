# Function: canViewModel()

```ts
function canViewModel(actor: ModelLibraryActor, model: Pick<ModelRow, "scope" | "family_id">): boolean;
```

判断执行者能否读取模型详情/当前 revision manifest。

已发布且 RuntimeProfile 与资产完整的系统模型对所有成员可见；家庭模型要求同一家庭。
管理者对草稿可见（工作台）；草稿的公开读取只在管理者语境下成立，由调用方按 `canManage` 区分。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

### model

`Pick`\<[`ModelRow`](../interfaces/ModelRow.md), `"scope"` \| `"family_id"`\>

模型行。

## Returns

`boolean`

可见返回 true。
