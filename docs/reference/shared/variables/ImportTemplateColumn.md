# Variable: ImportTemplateColumn

```ts
const ImportTemplateColumn: ZodObject<{
  description: ZodString;
  example: ZodString;
  name: ZodString;
  required: ZodBoolean;
}, $strip>;
```

CSV 导入模板列定义（物品侧字段映射的机器可读契约）。

端点引用：`GET /admin/items/import/template`。
