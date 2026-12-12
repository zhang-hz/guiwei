# Interface: FileRow

`files` 表行。

## Properties

### committed\_at

```ts
readonly committed_at: Date | null;
```

提交时间。

***

### created\_at

```ts
readonly created_at: Date;
```

创建时间。

***

### deleted\_at

```ts
readonly deleted_at: Date | null;
```

软删时间。

***

### family\_id

```ts
readonly family_id: string | null;
```

归属家庭；系统文件为 null。

***

### height

```ts
readonly height: number | null;
```

图片高度（像素）。

***

### id

```ts
readonly id: string;
```

文件 ID。

***

### kind

```ts
readonly kind: 
  | "model_thumb"
  | "model_preview"
  | "item_photo"
  | "avatar"
  | "cabinet_photo"
  | "room_cover"
  | "reference_source"
  | "item_photo_display"
  | "item_photo_thumb"
  | "export_archive"
  | "import_csv";
```

文件用途。

***

### meta

```ts
readonly meta: Readonly<Record<string, unknown>>;
```

附加元数据（派生资产引用等）。

***

### mime

```ts
readonly mime: string;
```

声明 MIME。

***

### original\_name

```ts
readonly original_name: string | null;
```

原始文件名（仅展示）。

***

### sha256

```ts
readonly sha256: Buffer;
```

内容哈希（32 字节）。

***

### size\_bytes

```ts
readonly size_bytes: number;
```

字节数。

***

### source

```ts
readonly source: string | null;
```

来源：upload/worker/system。

***

### state

```ts
readonly state: "pending" | "committed" | "deleted";
```

生命周期状态。

***

### storage\_key

```ts
readonly storage_key: string;
```

MediaStore 内容寻址键。

***

### width

```ts
readonly width: number | null;
```

图片宽度（像素）；非图片为 null。
