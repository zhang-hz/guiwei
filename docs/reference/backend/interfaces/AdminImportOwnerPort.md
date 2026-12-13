# Interface: AdminImportOwnerPort

导入文件引用释放端口（只释放 `import_upload` owner，不删除业务行）。

## Methods

### releaseRef()

```ts
releaseRef(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: "import_upload", 
   ownerId: string
): Promise<boolean>;
```

解除导入上传的文件引用；若已无任何引用，由媒体层软删文件（宽限后 GC 回收字节）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

导入批次事务执行器。

##### fileId

`string`

文件 id。

##### ownerType

`"import_upload"`

固定 `import_upload`。

##### ownerId

`string`

上传会话 id。

#### Returns

`Promise`\<`boolean`\>

是否因无剩余引用而软删文件。
