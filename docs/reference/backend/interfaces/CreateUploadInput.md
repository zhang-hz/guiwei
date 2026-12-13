# Interface: CreateUploadInput

创建上传入参（共享 DTO 子集 + 服务端会话身份）。

## Properties

### familyId

```ts
readonly familyId: string;
```

家庭作用域。

***

### request

```ts
readonly request: {
  fileName: string;
  kind:   | "item_photo"
     | "avatar"
     | "cabinet_photo"
     | "room_cover"
     | "reference_source";
  mime: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
  referenceContext?: "model_generation";
  sha256?: string;
  sizeBytes: number;
};
```

共享请求体。

#### fileName

```ts
fileName: string;
```

原始文件名（≤255 字符，仅展示）。

#### kind

```ts
kind: 
  | "item_photo"
  | "avatar"
  | "cabinet_photo"
  | "room_cover"
  | "reference_source";
```

文件类型（不含派生图与导出包）。

#### mime

```ts
mime: "image/jpeg" | "image/png" | "image/webp" | "image/avif";
```

声明 MIME 类型（服务端校验魔数）；首版白名单 jpeg/png/webp/avif（ADR-158，HEIC/HEIF 不接收）。

#### referenceContext?

```ts
referenceContext?: "model_generation";
```

参考照片用途；`reference_source` 必填 `model_generation`。

#### sha256?

```ts
sha256?: string;
```

期望 sha256（64 位小写十六进制，可选；用于秒传与完成校验）。

#### sizeBytes

```ts
sizeBytes: number;
```

声明字节数（1–100MB）。

***

### userId

```ts
readonly userId: string;
```

创建者用户 ID。
