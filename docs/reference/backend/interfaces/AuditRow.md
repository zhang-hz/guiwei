# Interface: AuditRow

审计行（含操作者展示名）。

## Properties

### action

```ts
readonly action: string;
```

***

### actor\_name

```ts
readonly actor_name: string | null;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### entity\_id

```ts
readonly entity_id: string | null;
```

***

### entity\_type

```ts
readonly entity_type: string | null;
```

***

### failure\_code

```ts
readonly failure_code: string | null;
```

***

### id

```ts
readonly id: string;
```

***

### request\_id

```ts
readonly request_id: string | null;
```

***

### result

```ts
readonly result: "success" | "failure";
```

***

### summary

```ts
readonly summary: Readonly<Record<string, unknown>>;
```
