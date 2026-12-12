# Type Alias: ApiResponse\<Path *extends* keyof [`ApiPaths`](ApiPaths.md), Method *extends* keyof [`ApiPaths`](ApiPaths.md)\[`Path`\]\>

```ts
type ApiResponse<Path extends keyof ApiPaths, Method extends keyof ApiPaths[Path]> = ApiPaths[Path][Method] extends {
  responses: infer Responses;
} ? Responses extends Record<string | number, unknown> ? Responses : never : never;
```

按路径与 HTTP 方法取响应类型；无响应体时为 `never`。

## Type Parameters

### Path

`Path` *extends* keyof [`ApiPaths`](ApiPaths.md)

### Method

`Method` *extends* keyof [`ApiPaths`](ApiPaths.md)\[`Path`\]
