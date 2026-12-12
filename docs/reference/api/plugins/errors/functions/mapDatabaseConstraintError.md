# Function: mapDatabaseConstraintError()

```ts
function mapDatabaseConstraintError(error: unknown): MappedDatabaseError | null;
```

把 PostgreSQL 约束违反映射为稳定 Problem 错误。

## Parameters

### error

`unknown`

任意错误值。

## Returns

[`MappedDatabaseError`](../interfaces/MappedDatabaseError.md) \| `null`

可映射时返回错误码/详情；非 PostgreSQL 约束错误或其它约束返回 null。

## Remarks

删除模型/发行物时应用层引用守卫已覆盖绑定、未终结 target 与活跃 run；若并发写入或软删物品
使守卫漏判，数据库外键 RESTRICT（23503）是最后防线。这里映射为 409 `MODEL_IN_USE` 而不是
500，保持删除冲突语义稳定。其它约束（唯一/CHECK 等）继续走各自的领域映射或 500。
