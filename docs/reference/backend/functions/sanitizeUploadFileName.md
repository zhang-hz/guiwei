# Function: sanitizeUploadFileName()

```ts
function sanitizeUploadFileName(raw: string): string;
```

清洗并校验客户端声明的原始文件名。

## Parameters

### raw

`string`

客户端声明的文件名。

## Returns

`string`

清洗后的文件名；空字符串表示未提供。

## Throws

[MediaError](../classes/MediaError.md) `VALIDATION_FAILED`：含路径分隔符、`.`/`..`、控制字符或超长。
