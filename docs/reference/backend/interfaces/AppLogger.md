# Interface: AppLogger

日志器对外接口：只暴露结构化日志所需方法，便于测试注入静默实现。

## Methods

### child()

```ts
child(bindings: Record<string, unknown>): AppLogger;
```

派生带固定绑定字段的子日志器（如 `{ jobId }`）。

#### Parameters

##### bindings

`Record`\<`string`, `unknown`\>

#### Returns

`AppLogger`

***

### debug()

```ts
debug(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`

***

### error()

```ts
error(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`

***

### fatal()

```ts
fatal(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`

***

### info()

```ts
info(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`

***

### trace()

```ts
trace(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`

***

### warn()

```ts
warn(context: LogContext, message?: string): void;
```

#### Parameters

##### context

[`LogContext`](../type-aliases/LogContext.md)

##### message?

`string`

#### Returns

`void`
