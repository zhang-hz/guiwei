# Variable: ItemModelFindInput

```ts
const ItemModelFindInput: ZodObject<{
  limit: ZodOptional<ZodNumber>;
  queries: ZodArray<ZodString>;
}, $strict>;
```

`item.model.find` 输入契约。

## Remarks

`queries` 是同一物品的互补检索词（名称、别名、材质/形态等），服务端合并去重；
`limit` 是合并后的候选总量上限，缺省由调用方选择默认值。
