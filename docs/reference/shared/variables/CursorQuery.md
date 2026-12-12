# Variable: CursorQuery

```ts
const CursorQuery: ZodObject<{
  cursor: ZodOptional<ZodString>;
  limit: ZodDefault<ZodCoercedNumber<unknown>>;
}, $strip>;
```

游标分页查询参数。

约束：游标为 `base64url(JSON { k: [排序键值..., id] })` 的不透明字符串，客户端不得构造或解析；
服务端校验游标与筛选组合，非法返回 400 `INVALID_CURSOR`。默认 `limit=20`、上限 100。
