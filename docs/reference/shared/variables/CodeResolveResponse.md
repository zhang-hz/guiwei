# Variable: CodeResolveResponse

```ts
const CodeResolveResponse: ZodDiscriminatedUnion<[ZodObject<{
  code: ZodString;
  codeId: ZodUUID;
  container: ZodOptional<ZodObject<{
     cabinetId: ZodUUID;
     cellKey: ZodNullable<ZodString>;
     color: ZodNullable<ZodString>;
     id: ZodUUID;
     itemCount: ZodNumber;
     name: ZodString;
  }, $strip>>;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  item: ZodOptional<ZodObject<{
     categoryPath: ZodNullable<ZodString>;
     id: ZodUUID;
     name: ZodString;
     photoFileId: ZodNullable<ZodUUID>;
     quantity: ZodNumber;
     status: ZodString;
     unit: ZodString;
  }, $strip>>;
  kind: ZodLiteral<"hit">;
  location: ZodObject<{
     cabinetId: ZodNullable<ZodUUID>;
     cabinetName: ZodNullable<ZodString>;
     cellKey: ZodNullable<ZodString>;
     containerId: ZodNullable<ZodUUID>;
     path: ZodString;
     roomName: ZodNullable<ZodString>;
  }, $strip>;
}, $strip>, ZodObject<{
  code: ZodString;
  codeId: ZodUUID;
  entityId: ZodUUID;
  entityType: ZodEnum<{
     container: "container";
     item: "item";
  }>;
  kind: ZodLiteral<"target_deleted">;
  restoreAvailable: ZodLiteral<true>;
}, $strip>, ZodObject<{
  code: ZodString;
  codeId: ZodUUID;
  kind: ZodLiteral<"retired">;
  retiredAt: ZodNullable<ZodISODateTime>;
  retiredReason: ZodNullable<ZodEnum<{
     entity_purged: "entity_purged";
     label_damaged: "label_damaged";
     label_lost: "label_lost";
     manual: "manual";
     replaced_by_transfer: "replaced_by_transfer";
  }>>;
}, $strip>, ZodObject<{
  kind: ZodLiteral<"unknown">;
}, $strip>], "kind">;
```

`POST /codes/resolve` 响应（判别联合）。

## Remarks

`unknown` 统一覆盖“恢复点之后/跨部署残余/非本家庭”；跨家庭与不存在都返回 `unknown`
或 404 `CODE_NOT_FOUND` 的口径差异见 `docs/architecture/implementation/data-and-api.md` §7.19，
前端文案一致，不泄露存在性。
