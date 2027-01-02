# Interface: NormalizedUploadImage

新上传图片的服务端规范化结果。

## Properties

### converted

```ts
readonly converted: boolean;
```

是否发生重编码；false 表示源文件已是合规 WebP，字节未变。

***

### data

```ts
readonly data: Buffer;
```

最终入库字节；已合规 WebP 时为原始字节。

***

### height

```ts
readonly height: number;
```

最终像素高（方向纠正后）。

***

### mime

```ts
readonly mime: "image/webp";
```

最终 MIME（固定 `image/webp`）。

***

### sha256Hex

```ts
readonly sha256Hex: string;
```

最终字节 sha256（64 位小写十六进制）。

***

### sizeBytes

```ts
readonly sizeBytes: number;
```

最终字节数。

***

### sourceFormat

```ts
readonly sourceFormat: "jpeg" | "png" | "webp" | "avif";
```

源图片格式。

***

### sourceHeight

```ts
readonly sourceHeight: number;
```

源高（方向纠正前）。

***

### sourceMime

```ts
readonly sourceMime: string;
```

源声明 MIME。

***

### sourceWidth

```ts
readonly sourceWidth: number;
```

源宽（方向纠正前）。

***

### width

```ts
readonly width: number;
```

最终像素宽（方向纠正后）。
