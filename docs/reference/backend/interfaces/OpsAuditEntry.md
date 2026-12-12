# Interface: OpsAuditEntry

运维审计条目。

## Properties

### action

```ts
readonly action: string;
```

审计动作名，如 `ops.migrate`、`ops.seed`。

***

### failureCode?

```ts
readonly failureCode?: string;
```

失败时的稳定错误码/原因（不含敏感信息）。

***

### operatorId

```ts
readonly operatorId: string;
```

离线操作者身份（`--operator` 或 `OPS_OPERATOR_ID`）；不得为空。

***

### requestId?

```ts
readonly requestId?: string;
```

关联请求标识（离线命令可生成一个便于与其他日志串联）。

***

### result

```ts
readonly result: OpsAuditResult;
```

动作结果。

***

### summary?

```ts
readonly summary?: Readonly<Record<string, unknown>>;
```

结构化摘要（命令、版本、档位、计数等）；不得包含连接串、密钥或用户隐私。
