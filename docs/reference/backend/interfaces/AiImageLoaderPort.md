# Interface: AiImageLoaderPort

参考图片加载端口（识别时把媒体文件转成 data URL；生产由 media 适配，测试可注入假实现）。

## Methods

### load()

```ts
load(familyId: string, fileId: string): Promise<
  | {
  base64: string;
  mediaType: string;
}
| null>;
```

#### Parameters

##### familyId

`string`

##### fileId

`string`

#### Returns

`Promise`\<
  \| \{
  `base64`: `string`;
  `mediaType`: `string`;
\}
  \| `null`\>
