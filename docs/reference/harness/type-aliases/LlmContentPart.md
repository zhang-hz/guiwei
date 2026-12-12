# Type Alias: LlmContentPart

```ts
type LlmContentPart = 
  | {
  text: string;
  type: "text";
}
  | {
  base64: string;
  mediaType: string;
  type: "image";
};
```

多模态消息分片。

## Remarks

图片只以 data URL 分片形式随请求传递（由媒体模块完成重编码、去 EXIF、限制长边）；
分片不得进入日志、错误或持久化字段。
