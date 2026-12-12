# Function: toUploadStatusDto()

```ts
function toUploadStatusDto(session: UploadSessionRow, now: Date): {
  expiresAt: string;
  receivedBytes: number;
  status: "expired" | "open" | "completed" | "aborted";
  uploadId: string;
};
```

把 upload_sessions 行映射为共享状态 DTO。

## Parameters

### session

[`UploadSessionRow`](../interfaces/UploadSessionRow.md)

### now

`Date`

## Returns

### expiresAt

```ts
expiresAt: string = Timestamp;
```

会话过期时间（UTC）。

### receivedBytes

```ts
receivedBytes: number;
```

已接收字节数。

### status

```ts
status: "expired" | "open" | "completed" | "aborted" = UploadStatus;
```

会话状态。

### uploadId

```ts
uploadId: string;
```

上传会话 id。
