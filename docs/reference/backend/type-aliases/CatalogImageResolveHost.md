# Type Alias: CatalogImageResolveHost

```ts
type CatalogImageResolveHost = (hostname: string) => Promise<readonly string[]>;
```

主机名 → 全部解析地址（测试注入确定性结果）。

## Parameters

### hostname

`string`

## Returns

`Promise`\<readonly `string`[]\>
