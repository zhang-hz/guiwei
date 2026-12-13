# Function: Page()

```ts
function Page<T extends ZodType<unknown, unknown, $ZodTypeInternals<unknown, unknown>>>(item: T): ZodObject<{
  hasMore: ZodBoolean;
  items: ZodArray<T>;
  nextCursor: ZodNullable<ZodString>;
  total: ZodOptional<ZodNumber>;
}, $strip>;
```

游标分页响应工厂：为任意条目 schema 生成 `Page<T>`。

## Type Parameters

### T

`T` *extends* `ZodType`\<`unknown`, `unknown`, `$ZodTypeInternals`\<`unknown`, `unknown`\>\>

## Parameters

### item

`T`

单条条目 schema。

## Returns

`ZodObject`\<\{
  `hasMore`: `ZodBoolean`;
  `items`: `ZodArray`\<`T`\>;
  `nextCursor`: `ZodNullable`\<`ZodString`\>;
  `total`: `ZodOptional`\<`ZodNumber`\>;
\}, `$strip`\>

分页响应 schema：`items`、`nextCursor`、`hasMore` 与可选的 `total`。

## Remarks

`total` 仅管理台与通知列表返回，用于展示，不参与翻页。
