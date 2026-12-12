# Function: assertIfMatch()

```ts
function assertIfMatch(request: FastifyRequest, currentVersion: number): void;
```

校验 `If-Match` 并与当前版本比较。

## Parameters

### request

`FastifyRequest`

Fastify 请求。

### currentVersion

`number`

资源当前版本；调用方已确认资源存在。

## Returns

`void`

## Throws

HttpError 缺失 If-Match → 428；版本不匹配 → 409（附 current/currentVersion）。
