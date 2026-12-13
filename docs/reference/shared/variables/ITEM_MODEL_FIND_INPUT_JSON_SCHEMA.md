# Variable: ITEM\_MODEL\_FIND\_INPUT\_JSON\_SCHEMA

```ts
const ITEM_MODEL_FIND_INPUT_JSON_SCHEMA: Readonly<Record<string, unknown>>;
```

`item.model.find` 输入 JSON Schema（Provider 工具声明）。

## Remarks

由共享 Zod schema 派生，避免工具声明与运行时校验出现第二套字段定义。
