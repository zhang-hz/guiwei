# Interface: LlmToolDeclaration

模型可见的工具声明；由 ToolDefinition 的注册契约转换而来。

## Properties

### description

```ts
readonly description: string;
```

模型可读的一句话用途说明。

***

### inputSchema

```ts
readonly inputSchema: JsonSchema;
```

入参 schema；模型据此生成 arguments。

***

### name

```ts
readonly name: string;
```

工具名（与 `${namespace}.${name}` 中的 name 一致）。
