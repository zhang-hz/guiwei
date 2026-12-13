# Interface: ArchiveInput

归档写入入参。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

归档字节（CSV/ZIP）。

***

### familyId

```ts
readonly familyId: string;
```

归属家庭。

***

### meta

```ts
readonly meta: Readonly<Record<string, unknown>>;
```

业务元信息（format/rows 等，不含敏感内容）。

***

### mime

```ts
readonly mime: string;
```

MIME（导出格式）。

***

### originalName

```ts
readonly originalName: string;
```

下载展示名（只展示，不参与路径）。

***

### ownerId

```ts
readonly ownerId: string;
```

引用方 id（`export_jobs.id`）。

***

### ownerType

```ts
readonly ownerType: "export_job";
```

引用方类型（当前仅导出：`export_job`）。
