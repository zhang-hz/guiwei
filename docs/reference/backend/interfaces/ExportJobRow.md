# Interface: ExportJobRow

导出任务行（`export_jobs`）。

## Properties

### created\_at

```ts
readonly created_at: Date;
```

***

### created\_by

```ts
readonly created_by: string | null;
```

***

### error

```ts
readonly error: unknown;
```

***

### expires\_at

```ts
readonly expires_at: Date | null;
```

***

### family\_id

```ts
readonly family_id: string;
```

***

### file\_id

```ts
readonly file_id: string | null;
```

***

### filters

```ts
readonly filters: Readonly<Record<string, unknown>>;
```

***

### finished\_at

```ts
readonly finished_at: Date | null;
```

***

### format

```ts
readonly format: "json_zip" | "csv";
```

***

### id

```ts
readonly id: string;
```

***

### progress

```ts
readonly progress: number;
```

***

### row\_count

```ts
readonly row_count: number | null;
```

***

### status

```ts
readonly status: "queued" | "failed" | "expired" | "processing" | "ready";
```
