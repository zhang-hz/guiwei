# Function: generateRecoveryCode()

```ts
function generateRecoveryCode(): string;
```

生成恢复码：26 位 Base32（约 130 bit）按 4 位分组，规范化后不区分大小写。

使用 `randomBytes(26)` 逐字节取模：字母表长度 32 整除 256，不存在模偏置。

## Returns

`string`
