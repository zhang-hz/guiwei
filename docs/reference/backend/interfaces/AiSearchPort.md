# Interface: AiSearchPort

关键词检索端口（AI 解析后的召回通道；不可用时由能力服务显式报错，不降级）。

## Methods

### search()

```ts
search(input: {
  familyId: string;
  filters?: Readonly<Record<string, unknown>>;
  limit: number;
  q: string;
}): Promise<{
  results: readonly {
     category: string | null;
     deepLink: string;
     itemId: string;
     location: {
        cabinetId: string | null;
        cabinetName: string | null;
        cellKey: string | null;
        containerId: string | null;
        pathText: string;
        roomId: string | null;
        roomName: string | null;
     };
     matchedTerms: string[];
     matchReason: "semantic" | "name" | "alias" | "pinyin" | "fuzzy" | null;
     name: string;
     score: number;
     status: "stored" | "lent" | "lost" | "discarded" | "donated" | "wishlist";
     thumbUrl: string | null;
  }[];
  suggestions: readonly string[];
}>;
```

#### Parameters

##### input

###### familyId

`string`

###### filters?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### limit

`number`

###### q

`string`

#### Returns

`Promise`\<\{
  `results`: readonly \{
     `category`: `string` \| `null`;
     `deepLink`: `string`;
     `itemId`: `string`;
     `location`: \{
        `cabinetId`: `string` \| `null`;
        `cabinetName`: `string` \| `null`;
        `cellKey`: `string` \| `null`;
        `containerId`: `string` \| `null`;
        `pathText`: `string`;
        `roomId`: `string` \| `null`;
        `roomName`: `string` \| `null`;
     \};
     `matchedTerms`: `string`[];
     `matchReason`: `"semantic"` \| `"name"` \| `"alias"` \| `"pinyin"` \| `"fuzzy"` \| `null`;
     `name`: `string`;
     `score`: `number`;
     `status`: `"stored"` \| `"lent"` \| `"lost"` \| `"discarded"` \| `"donated"` \| `"wishlist"`;
     `thumbUrl`: `string` \| `null`;
  \}[];
  `suggestions`: readonly `string`[];
\}\>
