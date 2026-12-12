# Function: assertClayGenerationAvailability()

```ts
function assertClayGenerationAvailability(
   executor: SqlExecutor, 
   input: Pick<ClayGenerationInput, "familyId" | "memberId">, 
   flags: {
  aiEnabled: boolean;
  generationEnabled: boolean;
}
): Promise<void>;
```

校验部署/家庭/成员三层 AI 可用性（create/instruction 模式）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

`Pick`\<[`ClayGenerationInput`](../interfaces/ClayGenerationInput.md), `"familyId"` \| `"memberId"`\>

家庭与操作者。

### flags

部署级开关。

#### aiEnabled

`boolean`

#### generationEnabled

`boolean`

## Returns

`Promise`\<`void`\>

## Throws

部署关闭 503 语义 / 家庭关闭 / 成员未授权 / 身份不存在。
