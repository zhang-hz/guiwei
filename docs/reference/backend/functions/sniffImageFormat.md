# Function: sniffImageFormat()

```ts
function sniffImageFormat(bytes: Uint8Array): DetectedImageFormat;
```

嗅探图片格式。

## Parameters

### bytes

`Uint8Array`

文件头字节（至少前 64 字节，可更少）。

## Returns

`DetectedImageFormat`

检测到的格式；未知返回 `unknown`。
