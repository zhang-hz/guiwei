# Function: sanitizeUploadFileName()

```ts
function sanitizeUploadFileName(raw: string): string;
```

清洗并校验客户端声明的原始文件名。

文件名只用于展示与审计关联，不参与磁盘路径（存储使用内容寻址键）；仍显式拒绝路径分隔符、
`.`/`..`、NUL 与控制字符，避免把路径穿越语义或日志注入带入下游。空文件名按「未提供」处理。

## Parameters

### raw

`string`

客户端声明的文件名。

## Returns

`string`

清洗后的文件名；空字符串表示未提供。

## Throws

[MediaError](../classes/MediaError.md) `VALIDATION_FAILED`：含路径分隔符、`.`/`..`、控制字符或超长。
