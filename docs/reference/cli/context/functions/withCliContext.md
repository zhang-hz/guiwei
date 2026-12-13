# Function: withCliContext()

```ts
function withCliContext<T>(options: GlobalOptions, work: (context: CliContext) => Promise<T>): Promise<T>;
```

装配上下文并执行命令，随后关闭连接池。

## Type Parameters

### T

`T`

命令返回值（CLI 中通常为退出码）。

## Parameters

### options

[`GlobalOptions`](../interfaces/GlobalOptions.md)

全局选项。

### work

(`context`: [`CliContext`](../interfaces/CliContext.md)) => `Promise`\<`T`\>

命令实现。

## Returns

`Promise`\<`T`\>

命令返回值。

## Throws

ConfigError 配置非法或缺少 operator 身份时抛出（含只读命令）。
