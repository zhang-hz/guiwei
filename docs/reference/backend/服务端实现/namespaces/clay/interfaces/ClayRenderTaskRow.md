# Interface: ClayRenderTaskRow

渲染任务行。

## Properties

### attempts

```ts
readonly attempts: number;
```

***

### claimed\_at

```ts
readonly claimed_at: Date | null;
```

***

### claimed\_by

```ts
readonly claimed_by: string | null;
```

***

### completed\_at

```ts
readonly completed_at: Date | null;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### deadline\_at

```ts
readonly deadline_at: Date | null;
```

***

### error

```ts
readonly error: unknown;
```

***

### expected

```ts
readonly expected: Readonly<Record<string, unknown>>;
```

***

### fallback\_job\_id

```ts
readonly fallback_job_id: string | null;
```

***

### fallback\_reason

```ts
readonly fallback_reason: string | null;
```

***

### family\_id

```ts
readonly family_id: string;
```

***

### id

```ts
readonly id: string;
```

***

### ir

```ts
readonly ir: unknown;
```

***

### ir\_hash

```ts
readonly ir_hash: string;
```

***

### kind

```ts
readonly kind: "author-check" | "final-five" | "preview";
```

***

### lease\_expires\_at

```ts
readonly lease_expires_at: Date | null;
```

***

### lease\_token

```ts
readonly lease_token: string | null;
```

***

### max\_attempts

```ts
readonly max_attempts: number;
```

***

### model\_id

```ts
readonly model_id: string;
```

***

### purpose

```ts
readonly purpose: "model_render" | "authoring_preview";
```

***

### render\_key

```ts
readonly render_key: string | null;
```

***

### rendered\_by

```ts
readonly rendered_by: "client" | "server" | null;
```

***

### result

```ts
readonly result: unknown;
```

***

### revision

```ts
readonly revision: number | null;
```

***

### run\_id

```ts
readonly run_id: string | null;
```

***

### state

```ts
readonly state: 
  | "queued"
  | "failed"
  | "canceled"
  | "validated"
  | "expired"
  | "server_fallback"
  | "claimed";
```

***

### updated\_at

```ts
readonly updated_at: Date;
```

***

### user\_id

```ts
readonly user_id: string | null;
```

***

### view\_set\_version

```ts
readonly view_set_version: string;
```

***

### views

```ts
readonly views: readonly string[];
```
