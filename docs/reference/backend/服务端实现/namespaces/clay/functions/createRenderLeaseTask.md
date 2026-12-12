# Function: createRenderLeaseTask()

```ts
function createRenderLeaseTask(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: CreateClientRenderTaskInput
): Promise<CreateRenderTaskResult>;
```

创建客户端渲染任务。

- model_render：以 revision 的落库 IR 为准，同 revision+用途活跃任务幂等；
- authoring_preview：IR 随任务写入（候选 revision 可能尚未落库），同 run+irHash+kind 幂等；
- 灰度关闭/无在线 WebGL2 客户端时返回 task=null，调用方立即走服务端兜底。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

[`CreateClientRenderTaskInput`](../interfaces/CreateClientRenderTaskInput.md)

家庭/模型/revision/IR/用途/视图/截止时间。

## Returns

`Promise`\<[`CreateRenderTaskResult`](../interfaces/CreateRenderTaskResult.md)\>

`{task, replayed}`；无客户端时 task=null。

## Throws

revision 不存在/版本不一致。
