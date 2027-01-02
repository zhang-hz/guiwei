# Function: toWebpFileName()

```ts
function toWebpFileName(fileName: string): string;
```

把上传文件名归一为 WebP 输出文件名（仅展示/审计，不参与存储路径）。

## Parameters

### fileName

`string`

已通过服务端清洗的展示文件名。

## Returns

`string`

替换或追加 `.webp` 扩展名后的文件名；空文件名返回空字符串，由调用方决定是否存 null。

## Remarks

只替换最后一个扩展名，保留其余点号与大小写；不解析路径、不访问文件系统。
