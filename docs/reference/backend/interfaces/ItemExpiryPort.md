# Interface: ItemExpiryPort

物品级到期日批量端口（items 模块提供）。

## Methods

### getExpiries()

```ts
getExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>>;
```

批量读取物品级到期日（`YYYY-MM-DD`；无到期日/无该物品返回 null/缺省）。

#### Parameters

##### familyId

`string`

##### itemIds

readonly `string`[]

#### Returns

`Promise`\<`Map`\<`string`, `string` \| `null`\>\>
