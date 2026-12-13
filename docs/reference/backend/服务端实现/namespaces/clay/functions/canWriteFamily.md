# Function: canWriteFamily()

```ts
function canWriteFamily(actor: ModelLibraryActor): boolean;
```

判断执行者在当前家庭是否具备写权限（editor 语义）。

## Parameters

### actor

[`ModelLibraryActor`](../interfaces/ModelLibraryActor.md)

执行者快照。

## Returns

`boolean`

有家庭且角色可写时返回 true。
