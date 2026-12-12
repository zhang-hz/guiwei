# Function: canonicalJsonString()

```ts
function canonicalJsonString(value: unknown): string;
```

确定性 JSON 序列化（对象键升序、数组保序、数字量化 4 位、-0 归一）。

## Parameters

### value

`unknown`

任意 JSON 兼容值。

## Returns

`string`

无空白 canonical JSON。

## Throws

遇到非有限数字/undefined/函数等不可序列化值。
