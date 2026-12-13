# Variable: CabinetDeleteResponse

```ts
const CabinetDeleteResponse: ZodObject<{
  deletedCabinetId: ZodString;
  movedContainers: ZodNumber;
  movedItems: ZodNumber;
  version: ZodNumber;
}, $strip>;
```

删除柜体响应（软删进入 30 天回收站）。
