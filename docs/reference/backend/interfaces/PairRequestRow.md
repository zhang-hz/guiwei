# Interface: PairRequestRow

配对票据行。

## Properties

### approved\_at

```ts
approved_at: Date | null;
```

***

### approved\_by

```ts
approved_by: string | null;
```

***

### attempts

```ts
attempts: number;
```

***

### consumed\_at

```ts
consumed_at: Date | null;
```

***

### created\_at

```ts
created_at: Date;
```

***

### denied\_at

```ts
denied_at: Date | null;
```

***

### expires\_at

```ts
expires_at: Date;
```

***

### id

```ts
id: string;
```

***

### pc\_context

```ts
pc_context: unknown;
```

***

### session\_id

```ts
session_id: string | null;
```

***

### status

```ts
status: "expired" | "approved" | "pending" | "consumed" | "denied";
```

***

### user\_code

```ts
user_code: string;
```
