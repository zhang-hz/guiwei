# Function: isRunFailure()

```ts
function isRunFailure(value: unknown): value is RunFailure;
```

判断未知值是否为结构化失败。

## Parameters

### value

`unknown`

待判断值。

## Returns

`value is RunFailure`

具备字符串 `code` 且分类码已登记时返回 `true`。
