# Interface: ToolDefinition

工具定义：领域模块注册到 ToolRegistry 的唯一形态。

## Remarks

输入与输出都是 JSON Schema；`execute` 接收已通过输入校验的 JSON 值，返回 canonical value。
`render` 只生成模型可见内容，`presentationMeta` 只生成 UI 回放 meta；两者都不得包含业务决策。

## Properties

### description

```ts
readonly description: string;
```

模型可读用途说明；写入工具声明。

***

### inputSchema

```ts
readonly inputSchema: JsonSchema;
```

输入 schema；Registry 校验参数后才执行。

***

### name

```ts
readonly name: string;
```

工具名（如 `shape.lookup`）；全局唯一，不以命名空间为前缀。

***

### namespace

```ts
readonly namespace: ToolNamespace;
```

命名空间；决定可见宿主。

***

### outputSchema

```ts
readonly outputSchema: JsonSchema;
```

强制输出 schema；canonical value 校验失败即工具失败。

***

### retention

```ts
readonly retention: ToolRetention;
```

结果保留策略；只影响回填模型的 content。

***

### sideEffect

```ts
readonly sideEffect: ToolSideEffect;
```

副作用等级；`publish` 在此层永不接受。

***

### timeoutMs

```ts
readonly timeoutMs: number;
```

唯一执行策略：单次执行超时，毫秒，正整数；无重试策略、无动态 guard。

## Methods

### execute()

```ts
execute(args: JsonValue, context: ToolExecutionContext): Promise<JsonValue>;
```

执行工具。

#### Parameters

##### args

[`JsonValue`](../type-aliases/JsonValue.md)

已通过 `inputSchema` 校验的 JSON 参数。

##### context

[`ToolExecutionContext`](ToolExecutionContext.md)

Harness 注入的执行上下文（作用域、信号、调用 ID）。

#### Returns

`Promise`\<[`JsonValue`](../type-aliases/JsonValue.md)\>

canonical value；必须通过 `outputSchema` 校验。

***

### presentationMeta()

```ts
presentationMeta(args: JsonValue, value: JsonValue): JsonValue;
```

渲染 UI 回放 meta。

#### Parameters

##### args

[`JsonValue`](../type-aliases/JsonValue.md)

已校验的 JSON 参数。

##### value

[`JsonValue`](../type-aliases/JsonValue.md)

已校验的 canonical value。

#### Returns

[`JsonValue`](../type-aliases/JsonValue.md)

可 JSON 序列化的展示数据；不得包含业务决策。

***

### render()

```ts
render(args: JsonValue, value: JsonValue): string;
```

渲染模型可见内容。

#### Parameters

##### args

[`JsonValue`](../type-aliases/JsonValue.md)

已校验的 JSON 参数。

##### value

[`JsonValue`](../type-aliases/JsonValue.md)

已校验的 canonical value。

#### Returns

`string`

content 文本；Harness 按 retention 剪枝后回填上下文。
