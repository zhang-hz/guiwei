# Type Alias: JsonValue

```ts
type JsonValue = 
  | JsonPrimitive
  | JsonValue[]
  | {
[key: string]: JsonValue;
};
```

JSON 值：工具输入/输出（canonical value）、meta 与检查点数据只允许该类型。
