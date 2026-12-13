# Function: configureModelAssetBaseUrl()

```ts
function configureModelAssetBaseUrl(baseUrl?: string): void;
```

配置模型资产内容地址的公开基址（API 组合根调用）。

## Parameters

### baseUrl?

`string`

公开 CDN 基址；`undefined` 或空字符串表示恢复同源私有路径。

## Returns

`void`

## Remarks

尾部斜杠会归一化；本函数设置模块级不可变配置，同一进程内后续 URL 生成全部生效。
API 组合根必须在注册路由前调用，测试默认不配置。
