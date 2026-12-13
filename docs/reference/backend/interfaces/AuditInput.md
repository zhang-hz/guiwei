# Interface: AuditInput

审计写入参数。

## Properties

### action

```ts
action: string;
```

***

### actorUserId

```ts
actorUserId: string | null;
```

***

### entityId

```ts
entityId: string | null;
```

***

### entityType

```ts
entityType: string | null;
```

***

### failureCode?

```ts
failureCode?: string;
```

***

### familyId

```ts
familyId: string | null;
```

***

### ip?

```ts
ip?: string;
```

***

### requestId?

```ts
requestId?: string;
```

***

### result?

```ts
result?: "success" | "failure";
```

***

### sessionId

```ts
sessionId: string | null;
```

***

### summary?

```ts
summary?: Record<string, unknown>;
```

***

### userAgent?

```ts
userAgent?: string;
```
