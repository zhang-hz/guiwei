# Interface: TrashPhotoReleasePort

照片引用解除端口（worker 组合根以 media 服务实现；须在调用方事务内执行）。

## Methods

### release()

```ts
release(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: "item", 
   ownerId: string
): Promise<boolean>;
```

解除 `files` 对 `item` 的引用（引用归零时由 media 侧软删文件）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

##### fileId

`string`

##### ownerType

`"item"`

##### ownerId

`string`

#### Returns

`Promise`\<`boolean`\>
