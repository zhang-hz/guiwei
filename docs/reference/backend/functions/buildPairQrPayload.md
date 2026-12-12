# Function: buildPairQrPayload()

```ts
function buildPairQrPayload(
   publicOrigin: string, 
   qrSecret: string, 
   userCode: string
): string;
```

构造二维码内容：`<PUBLIC_ORIGIN>/pair#s=<qrSecret>&c=<userCode>`。

## Parameters

### publicOrigin

`string`

部署公开来源（配置已校验为 HTTPS 或本机开发地址）。

### qrSecret

`string`

32 字节 base64url secret。

### userCode

`string`

展示用用户码（`ABCD-EFGH`）。

## Returns

`string`

完整 HTTPS URL；secret 只在 fragment。
