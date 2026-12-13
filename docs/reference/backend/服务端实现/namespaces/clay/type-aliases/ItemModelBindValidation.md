# Type Alias: ItemModelBindValidation

```ts
type ItemModelBindValidation = 
  | {
  bindingDigest: string;
  ok: true;
}
  | {
  ok: false;
  reason: "model_missing" | "revision_missing" | "not_current";
};
```

新绑定校验结果。
