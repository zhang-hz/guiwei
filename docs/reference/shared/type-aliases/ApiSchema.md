# Type Alias: ApiSchema\<Name *extends* keyof [`ApiSchemas`](ApiSchemas.md)\>

```ts
type ApiSchema<Name extends keyof ApiSchemas> = ApiSchemas[Name];
```

按组件名取类型，例如 `ApiSchema<'ItemDTO'>`。

## Type Parameters

### Name

`Name` *extends* keyof [`ApiSchemas`](ApiSchemas.md)
