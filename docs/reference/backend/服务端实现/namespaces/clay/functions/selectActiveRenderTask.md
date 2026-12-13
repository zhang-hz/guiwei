# Function: selectActiveRenderTask()

```ts
function selectActiveRenderTask(executor: SqlExecutor, input: {
  familyId: string;
  irHash?: string | null;
  kind?: "author-check" | "final-five" | "preview";
  modelId: string;
  purpose: string;
  revision: number | null;
  runId?: string | null;
}): Promise<ClayRenderTaskRow | null>;
```

读取同用途活跃任务（幂等创建/重复入队）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### familyId

`string`

#### irHash?

`string` \| `null`

#### kind?

`"author-check"` \| `"final-five"` \| `"preview"`

#### modelId

`string`

#### purpose

`string`

#### revision

`number` \| `null`

#### runId?

`string` \| `null`

## Returns

`Promise`\<[`ClayRenderTaskRow`](../interfaces/ClayRenderTaskRow.md) \| `null`\>
