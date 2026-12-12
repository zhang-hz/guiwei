# Interface: NotifyInboxPort

扫描端口：待归位物品计数（items 模块实现）。

## Methods

### countInbox()

```ts
countInbox(familyId: string): Promise<number>;
```

统计家庭待归位物品数。

#### Parameters

##### familyId

`string`

家庭 id。

#### Returns

`Promise`\<`number`\>

待归位物品数量（0 表示无提醒）。
