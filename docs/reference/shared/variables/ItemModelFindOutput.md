# Variable: ItemModelFindOutput

```ts
const ItemModelFindOutput: ZodObject<{
  candidates: ZodArray<ZodObject<{
     code: ZodString;
     description: ZodString;
     name: ZodString;
     tags: ZodArray<ZodString>;
  }, $strict>>;
}, $strict>;
```

`item.model.find` 输出契约；不包含分类、作用域与尺寸。
