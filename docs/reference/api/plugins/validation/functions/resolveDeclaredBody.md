# Function: resolveDeclaredBody()

```ts
function resolveDeclaredBody(schema: 
  | ZodType<unknown, unknown, $ZodTypeInternals<unknown, unknown>>
  | undefined, rawBody: unknown): unknown;
```

归一“无业务请求体”端点的缺省 body。

## Parameters

### schema

  \| `ZodType`\<`unknown`, `unknown`, `$ZodTypeInternals`\<`unknown`, `unknown`\>\>
  \| `undefined`

路由声明的 body schema；未声明时返回 undefined。

### rawBody

`unknown`

Fastify 解析后的原始 body。

## Returns

`unknown`

交给 `parseInput` 的 body 值。

## Remarks

声明为 EmptyRequest 的写端点（如“全部已读”“退出家庭”）没有业务请求体：
前端可以完全不发 body（无 Content-Type、`request.body === undefined`），也可以显式发送
`{}`。传输层把缺省 body 归一为 `{}` 再交给严格空对象校验，两种形式等价；未知字段仍 422。
其它声明了 body 的端点缺省 body 仍按各自 schema 校验失败（422），不受本规则影响。
