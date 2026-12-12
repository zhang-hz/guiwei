# Variable: LOG\_REDACT\_PATHS

```ts
const LOG_REDACT_PATHS: readonly string[];
```

日志与错误响应中必须脱敏的字段路径。

## Remarks

覆盖 Cookie、Authorization、会话令牌、密码/恢复码哈希、邀请令牌、AI/目录/备份密钥与数据库连接串。
logger 的 redact 配置、Problem+JSON 序列化、审计摘要都从这里取清单，避免多处遗漏。
