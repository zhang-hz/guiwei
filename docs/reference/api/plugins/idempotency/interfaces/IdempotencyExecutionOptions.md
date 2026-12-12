# Interface: IdempotencyExecutionOptions

幂等响应持久化选项。

## Properties

### redactResponseFields?

```ts
readonly redactResponseFields?: readonly string[];
```

响应体中不得写入 `idempotency_keys`、重放时也不返回的敏感字段（顶层键名）。

#### Remarks

用于一次性凭据材料（如恢复码明文）：首次响应完整返回，持久化副本与重放响应
都移除这些字段，避免数据库/备份读取者获得未使用的认证凭据。字段缺失时按原样处理。
