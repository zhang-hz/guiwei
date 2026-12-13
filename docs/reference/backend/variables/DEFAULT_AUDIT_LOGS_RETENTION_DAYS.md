# Variable: DEFAULT\_AUDIT\_LOGS\_RETENTION\_DAYS

```ts
const DEFAULT_AUDIT_LOGS_RETENTION_DAYS: 365 = 365;
```

审计日志默认保留期（天）。

## Remarks

单家庭审计量小、合规追溯价值高，默认保留一年；短于该值的清理需要产品/合规决策，
不通过环境变量缩短默认口径。
