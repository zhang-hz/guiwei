# Interface: SpacesTrashFileReleasePort

文件引用解除端口（worker 组合根以 media 服务实现；须在调用方事务内执行）。

## Methods

### release()

```ts
release(
   tx: SqlExecutor, 
   fileId: string, 
   ownerType: "cabinet" | "room", 
   ownerId: string
): Promise<boolean>;
```

解除柜体/房间封面文件引用（引用归零时由 media 侧软删文件）。

#### Parameters

##### tx

[`SqlExecutor`](SqlExecutor.md)

调用方事务。

##### fileId

`string`

文件 id。

##### ownerType

`"cabinet"` \| `"room"`

引用方类型（柜体/房间封面）。

##### ownerId

`string`

柜体/房间 id。

#### Returns

`Promise`\<`boolean`\>

是否因无剩余引用而软删文件。
