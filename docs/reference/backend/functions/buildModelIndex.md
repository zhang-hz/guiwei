# Function: buildModelIndex()

```ts
function buildModelIndex(read: AiModelSnapshotRead): BuildModelIndexResult;
```

构建请求内模型索引。

## Parameters

### read

[`AiModelSnapshotRead`](../interfaces/AiModelSnapshotRead.md)

模型库只读投影返回的可见模型与截断标记。

## Returns

[`BuildModelIndexResult`](../type-aliases/BuildModelIndexResult.md)

快照；去重后超过 [AI\_MODEL\_INDEX\_LIMIT](../variables/AI_MODEL_INDEX_LIMIT.md) 或读取被截断时返回稳定失败。

## Remarks

读取顺序使用目录投影顺序（`updatedAt DESC, id DESC`）；同名去重保留首次出现的位置，
家庭模型先出现而系统模型后出现时用系统模型替换该位置，保证系统模型优先且顺序稳定。
