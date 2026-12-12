# Variable: PhotosResponse

```ts
const PhotosResponse: ZodObject<{
  photos: ZodArray<ZodObject<{
     fileId: ZodString;
     height: ZodNullable<ZodNumber>;
     id: ZodString;
     isPrimary: ZodBoolean;
     sortOrder: ZodNumber;
     thumbUrl: ZodString;
     url: ZodString;
     width: ZodNullable<ZodNumber>;
  }, $strip>>;
}, $strip>;
```

照片列表响应（删除主图后服务端提升最小 sortOrder 为主图）。
