# Variable: TIMEOUT\_PROFILES

```ts
const TIMEOUT_PROFILES: Readonly<{
  default: Readonly<{
     statementTimeoutMs: 3000;
     timeoutMs: 5000;
  }>;
  modelPublish: Readonly<{
     statementTimeoutMs: 5000;
     timeoutMs: 10000;
  }>;
  structureApply: Readonly<{
     statementTimeoutMs: 10000;
     timeoutMs: 15000;
  }>;
  structureValidate: Readonly<{
     statementTimeoutMs: 3000;
     timeoutMs: 5000;
  }>;
  workerBatch: Readonly<{
     statementTimeoutMs: 30000;
     timeoutMs: 30000;
  }>;
}>;
```

常用操作的事务预算档位（backend.md §6.3）；调用方按操作类型选用。
