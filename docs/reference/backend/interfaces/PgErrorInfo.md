# Interface: PgErrorInfo

`pg` 错误的稳定字段子集（驱动错误对象同时是 Error）。

## Properties

### code

```ts
readonly code: string | undefined;
```

SQLSTATE；非数据库错误时为 undefined。

***

### message

```ts
readonly message: string;
```

驱动/服务端错误消息。
