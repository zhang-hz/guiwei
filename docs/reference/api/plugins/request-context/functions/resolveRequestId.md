# Function: resolveRequestId()

```ts
function resolveRequestId(headersIn: Record<string, string | string[] | undefined>): string;
```

由请求头解析请求 ID。

## Parameters

### headersIn

`Record`\<`string`, `string` \| `string`[] \| `undefined`\>

原始请求头（Node `IncomingHttpHeaders`）。

## Returns

`string`

合法客户端 ID；缺失/非法时生成 UUID。
