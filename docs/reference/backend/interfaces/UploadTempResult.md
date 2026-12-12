# Interface: UploadTempResult

上传临时文件写入结果。

## Properties

### sha256Hex

```ts
readonly sha256Hex: string;
```

流式计算的内容 sha256（小写十六进制）。

***

### sizeBytes

```ts
readonly sizeBytes: number;
```

实际字节数。

***

### tempPath

```ts
readonly tempPath: string;
```

临时文件路径（服务端内部，不给客户端）。
