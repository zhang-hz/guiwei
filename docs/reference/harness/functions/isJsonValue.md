# Function: isJsonValue()

```ts
function isJsonValue(value: unknown): value is JsonValue;
```

判断值是否为合法 JSON 值（工具输入/输出只允许 JSON 值）。

## Parameters

### value

`unknown`

待判断值。

## Returns

`value is JsonValue`

为字符串/有限数字/布尔/null/JSON 数组/JSON 对象时返回 `true`。
