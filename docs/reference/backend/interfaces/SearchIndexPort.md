# Interface: SearchIndexPort

搜索索引入队端口（search.index.item）。

## Methods

### enqueue()

```ts
enqueue(
   tx: {
  query: unknown;
}, 
   itemId: string, 
   familyId: string, 
   itemVersion: number
): Promise<void>;
```

同事务入队物品索引任务。

#### Parameters

##### tx

事务句柄。

###### query

`unknown`

##### itemId

`string`

物品 id。

##### familyId

`string`

家庭 id。

##### itemVersion

`number`

#### Returns

`Promise`\<`void`\>
