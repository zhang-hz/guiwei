# Interface: LoadedCatalogImage

下载并完成魔数校验后的图片字节。

## Properties

### bytes

```ts
readonly bytes: Buffer;
```

完整图片字节；大小上限由下载端口保证。

***

### mime

```ts
readonly mime: CatalogImageMime;
```

由文件头归一出的 MIME，而不是响应声明的 Content-Type。
