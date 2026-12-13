# Interface: ItemExpiryReader

物品级到期日端口实现。

## Methods

### getExpiries()

```ts
getExpiries(familyId: string, itemIds: readonly string[]): Promise<Map<string, string | null>>;
```

#### Parameters

##### familyId

`string`

##### itemIds

readonly `string`[]

#### Returns

`Promise`\<`Map`\<`string`, `string` \| `null`\>\>
