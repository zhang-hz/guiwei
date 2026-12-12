# Variable: ContainerDeleteResponse

```ts
const ContainerDeleteResponse: ZodObject<{
  deletedContainerId: ZodString;
  movedContainers: ZodNumber;
  movedItems: ZodNumber;
}, $strip>;
```

删除容器响应（软删进入回收站，物品总数不变）。
