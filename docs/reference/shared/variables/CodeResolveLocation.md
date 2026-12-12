# Variable: CodeResolveLocation

```ts
const CodeResolveLocation: ZodObject<{
  cabinetId: ZodNullable<ZodUUID>;
  cabinetName: ZodNullable<ZodString>;
  cellKey: ZodNullable<ZodString>;
  containerId: ZodNullable<ZodUUID>;
  path: ZodString;
  roomName: ZodNullable<ZodString>;
}, $strip>;
```

位置路径（首屏完整展示；容器自身/父容器已扩展到路径）。
