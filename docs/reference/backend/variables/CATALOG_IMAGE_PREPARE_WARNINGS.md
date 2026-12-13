# Variable: CATALOG\_IMAGE\_PREPARE\_WARNINGS

```ts
const CATALOG_IMAGE_PREPARE_WARNINGS: {
  archiveFailed: "商品图保存失败，可继续创建并手动添加照片";
  blocked: "商品图地址不可访问，已跳过下载";
  cacheMissing: "未找到该条码的商品缓存，可继续创建并手动添加照片";
  failed: "商品图下载失败，可继续创建并手动添加照片";
  imageExpired: "商品图缓存已过期，可继续创建并手动添加照片";
  imageMissing: "商品缓存中没有商品图，可继续创建并手动添加照片";
  importerUnavailable: "商品图下载未启用，可继续创建并手动添加照片";
  timeout: "商品图下载超时，已跳过";
  tooLarge: "商品图超过大小限制，已跳过下载";
  unsupported: "商品图格式不支持，已跳过";
};
```

商品图准备的可读 warning（不是稳定错误码，不进入 `WARNING_CODES`）。

## Type Declaration

### archiveFailed

```ts
readonly archiveFailed: "商品图保存失败，可继续创建并手动添加照片" = '商品图保存失败，可继续创建并手动添加照片';
```

### blocked

```ts
readonly blocked: "商品图地址不可访问，已跳过下载" = '商品图地址不可访问，已跳过下载';
```

### cacheMissing

```ts
readonly cacheMissing: "未找到该条码的商品缓存，可继续创建并手动添加照片" = '未找到该条码的商品缓存，可继续创建并手动添加照片';
```

### failed

```ts
readonly failed: "商品图下载失败，可继续创建并手动添加照片" = '商品图下载失败，可继续创建并手动添加照片';
```

### imageExpired

```ts
readonly imageExpired: "商品图缓存已过期，可继续创建并手动添加照片" = '商品图缓存已过期，可继续创建并手动添加照片';
```

### imageMissing

```ts
readonly imageMissing: "商品缓存中没有商品图，可继续创建并手动添加照片" = '商品缓存中没有商品图，可继续创建并手动添加照片';
```

### importerUnavailable

```ts
readonly importerUnavailable: "商品图下载未启用，可继续创建并手动添加照片" = '商品图下载未启用，可继续创建并手动添加照片';
```

### timeout

```ts
readonly timeout: "商品图下载超时，已跳过" = '商品图下载超时，已跳过';
```

### tooLarge

```ts
readonly tooLarge: "商品图超过大小限制，已跳过下载" = '商品图超过大小限制，已跳过下载';
```

### unsupported

```ts
readonly unsupported: "商品图格式不支持，已跳过" = '商品图格式不支持，已跳过';
```

## Remarks

只说明「为什么没有图」，不包含源图 URL、appKey 或响应正文；
客户端据此提示用户可继续创建物品并手动补充照片。
