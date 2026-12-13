# Variable: ERROR\_CATALOG

```ts
const ERROR_CATALOG: Readonly<Record<ErrorCodeValue, ErrorSpec>>;
```

错误码注册表：code → HTTP 状态、文案 key 与场景摘要；契约测试据此断言码集合封闭。
