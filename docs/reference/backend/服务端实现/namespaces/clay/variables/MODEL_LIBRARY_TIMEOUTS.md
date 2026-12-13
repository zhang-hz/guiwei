# Variable: MODEL\_LIBRARY\_TIMEOUTS

```ts
const MODEL_LIBRARY_TIMEOUTS: Readonly<{
  environment: Readonly<{
     statementTimeoutMs: 30000;
     timeoutMs: 180000;
  }>;
  read: Readonly<{
     statementTimeoutMs: 3000;
     timeoutMs: 5000;
  }>;
  readEnvironment: Readonly<{
     statementTimeoutMs: 10000;
     timeoutMs: 30000;
  }>;
  write: Readonly<{
     statementTimeoutMs: 5000;
     timeoutMs: 10000;
  }>;
}>;
```

模型库事务超时档位（§10.3）。
