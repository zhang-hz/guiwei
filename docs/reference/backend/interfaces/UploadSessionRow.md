# Interface: UploadSessionRow

`upload_sessions` 表行。

## Properties

### completed\_at

```ts
readonly completed_at: Date | null;
```

完成时间。

***

### created\_at

```ts
readonly created_at: Date;
```

创建时间。

***

### declared\_mime

```ts
readonly declared_mime: string;
```

声明 MIME。

***

### declared\_name

```ts
readonly declared_name: string | null;
```

声明文件名。

***

### declared\_size

```ts
readonly declared_size: number;
```

声明字节数。

***

### expires\_at

```ts
readonly expires_at: Date;
```

过期时间。

***

### family\_id

```ts
readonly family_id: string;
```

归属家庭。

***

### final\_sha256

```ts
readonly final_sha256: Buffer<ArrayBufferLike> | null;
```

规范化后的最终内容摘要（服务端把源图转为 WebP 后写入；旧会话为空）。

***

### id

```ts
readonly id: string;
```

上传会话 ID。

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

文件用途（上传白名单子集）。

***

### mode

```ts
readonly mode: "api_stream" | "api_resumable" | "presigned";
```

上传模式；首版固定 `api_stream`。

***

### part\_size

```ts
readonly part_size: number | null;
```

分片大小（P1）。

***

### received\_bytes

```ts
readonly received_bytes: number;
```

已接收字节数。

***

### received\_parts

```ts
readonly received_parts: number;
```

已接收分片数（P1）。

***

### sha256\_expected

```ts
readonly sha256_expected: Buffer<ArrayBufferLike> | null;
```

客户端声明的整体 sha256（可空）。

***

### status

```ts
readonly status: "expired" | "open" | "completed" | "aborted";
```

会话状态。

***

### total\_parts

```ts
readonly total_parts: number | null;
```

总分片数（P1）。

***

### user\_id

```ts
readonly user_id: string;
```

创建者用户 ID。
