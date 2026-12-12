# Class: ToolExecutor

工具执行器；一个 RunEngine 实例持有一个执行器。

## Constructors

### Constructor

```ts
new ToolExecutor(options: ToolExecutorOptions): ToolExecutor;
```

#### Parameters

##### options

[`ToolExecutorOptions`](../interfaces/ToolExecutorOptions.md)

产物存储与时钟。

#### Returns

`ToolExecutor`

## Methods

### execute()

```ts
execute(
   tool: ToolDefinition, 
   request: ToolCallRequest, 
   options: ToolExecuteOptions
): Promise<ToolExecutionOutcome>;
```

串行执行一次工具调用。

#### Parameters

##### tool

[`ToolDefinition`](../interfaces/ToolDefinition.md)

已授权并解析的工具定义。

##### request

[`ToolCallRequest`](../interfaces/ToolCallRequest.md)

调用请求（参数 JSON、作用域、信号）。

##### options

[`ToolExecuteOptions`](../interfaces/ToolExecuteOptions.md)

重试次数。

#### Returns

`Promise`\<[`ToolExecutionOutcome`](../type-aliases/ToolExecutionOutcome.md)\>

成功（含剪枝后 content、canonical value、artifact 引用）或结构化失败；
参数/schema 校验失败不计入执行尝试次数。
