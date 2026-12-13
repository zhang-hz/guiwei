# Interface: JsonSchemaIssue

校验问题：字段路径 + 中文原因。

## Properties

### message

```ts
readonly message: string;
```

中文原因；可直接提供给模型修正或写入错误摘要。

***

### path

```ts
readonly path: string;
```

相对根数据的 JSON 路径，如 `$.items[0].name`；根为 `$`。
