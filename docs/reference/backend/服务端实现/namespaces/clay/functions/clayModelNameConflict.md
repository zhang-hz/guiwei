# Function: clayModelNameConflict()

```ts
function clayModelNameConflict(): ClayDomainError;
```

同家庭模型同名（`uq_clay_models_family_name` 唯一索引冲突）。

## Returns

[`ClayDomainError`](../classes/ClayDomainError.md)

稳定 `MODEL_NAME_CONFLICT`（409）；前端据此给出可执行文案（改名或复用原模型），
  不再泛化为“家人刚更新过这个模型”的版本冲突。
