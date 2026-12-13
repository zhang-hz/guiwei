# Function: parseInput()

```ts
function parseInput<T>(
   schema: ZodType<T>, 
   value: unknown, 
   location: string
): T;
```

用共享 Zod schema 校验入参。

## Type Parameters

### T

`T`

schema 推导类型。

## Parameters

### schema

`ZodType`\<`T`\>

Zod schema。

### value

`unknown`

原始值。

### location

`string`

入参位置（用于错误路径前缀）。

## Returns

`T`

校验后的值。

## Throws

HttpError 校验失败时返回 422 `VALIDATION_FAILED`（带字段级 errors）。
