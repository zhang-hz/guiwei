# Interface: JsonSchema

工具契约支持的 JSON Schema 子集。

## Remarks

仅允许下列关键字；`description`/`title` 是注解，不参与校验。
校验器对未登记关键字报错，因此新增能力必须先扩展本类型与 `assertSupportedJsonSchema`。

## Properties

### additionalProperties?

```ts
readonly additionalProperties?: boolean | JsonSchema;
```

额外属性策略：`false` 禁止未声明键，`true` 允许任意键，schema 表示额外键需符合该 schema。

***

### allOf?

```ts
readonly allOf?: readonly JsonSchema[];
```

同时满足全部子 schema。

***

### anyOf?

```ts
readonly anyOf?: readonly JsonSchema[];
```

至少满足一个子 schema。

***

### const?

```ts
readonly const?: JsonValue;
```

取值必须等于该常量（深比较）。

***

### description?

```ts
readonly description?: string;
```

人类可读说明；不参与校验。

***

### enum?

```ts
readonly enum?: readonly JsonValue[];
```

取值必须等于其中一项（深比较）。

***

### exclusiveMaximum?

```ts
readonly exclusiveMaximum?: number;
```

数值上界（不含）。

***

### exclusiveMinimum?

```ts
readonly exclusiveMinimum?: number;
```

数值下界（不含）。

***

### items?

```ts
readonly items?: JsonSchema;
```

数组元素 schema；所有元素都需通过。

***

### maximum?

```ts
readonly maximum?: number;
```

数值上界（含）。

***

### maxItems?

```ts
readonly maxItems?: number;
```

数组最多元素数。

***

### maxLength?

```ts
readonly maxLength?: number;
```

字符串最多字符数（按 Unicode 码点计数）。

***

### minimum?

```ts
readonly minimum?: number;
```

数值下界（含）。

***

### minItems?

```ts
readonly minItems?: number;
```

数组最少元素数。

***

### minLength?

```ts
readonly minLength?: number;
```

字符串最少字符数（按 Unicode 码点计数）。

***

### multipleOf?

```ts
readonly multipleOf?: number;
```

数值必须是该正数的整数倍。

***

### not?

```ts
readonly not?: JsonSchema;
```

必须不满足该子 schema。

***

### oneOf?

```ts
readonly oneOf?: readonly JsonSchema[];
```

恰好满足一个子 schema。

***

### pattern?

```ts
readonly pattern?: string;
```

字符串必须匹配的正则（ECMAScript 语法）。

***

### properties?

```ts
readonly properties?: Readonly<Record<string, JsonSchema>>;
```

对象属性 schema；只对对象值生效。

***

### required?

```ts
readonly required?: readonly string[];
```

必填属性名；只对对象值生效。

***

### title?

```ts
readonly title?: string;
```

人类可读标题；不参与校验。

***

### type?

```ts
readonly type?: 
  | JsonSchemaType
  | readonly JsonSchemaType[];
```

允许的数据类型；数组表示多选一。省略时按其他关键字对相应类型生效。
