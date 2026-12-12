# Interface: AdminImportFilePort

导入文件读取端口（媒体模块实现；返回原始字节）。

## Methods

### readCsv()

```ts
readCsv(scope: ItemScope, fileId: string): Promise<{
  bytes: Buffer;
  mime: string;
}>;
```

读取家庭内已上传文件的原始字节（CSV）。

#### Parameters

##### scope

[`ItemScope`](ItemScope.md)

家庭作用域。

##### fileId

`string`

文件 id。

#### Returns

`Promise`\<\{
  `bytes`: `Buffer`;
  `mime`: `string`;
\}\>

字节内容与 MIME。
