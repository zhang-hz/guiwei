# Function: createModelLibraryDraftPort()

```ts
function createModelLibraryDraftPort(binding: ModelLibraryRunBinding): ClayDraftPort;
```

创建模型库 Run 的草稿端口：内容链的中间草稿不写旧模型表，成功收尾时统一登记候选 revision。

## Parameters

### binding

[`ModelLibraryRunBinding`](../interfaces/ModelLibraryRunBinding.md)

模型库 Run 绑定。

## Returns

[`ClayDraftPort`](../interfaces/ClayDraftPort.md)

authoring `ClayDraftPort` 实现。
