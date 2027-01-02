# Variable: UPLOAD\_IMAGE\_WEBP\_QUALITY

```ts
const UPLOAD_IMAGE_WEBP_QUALITY: 0.82 = 0.82;
```

新上传图片的 WebP 质量（0–1）。

## Remarks

浏览器 `canvas.toBlob` 直接使用本值；服务端 sharp 使用对应的 1–100 整数。
客户端与服务端必须共用该常量，避免两端画质漂移。
