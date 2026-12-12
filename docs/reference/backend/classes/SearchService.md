# Class: SearchService

检索服务。

## Constructors

### Constructor

```ts
new SearchService(options: SearchServiceOptions): SearchService;
```

#### Parameters

##### options

[`SearchServiceOptions`](../interfaces/SearchServiceOptions.md)

#### Returns

`SearchService`

## Methods

### search()

```ts
search(scope: FamilyScope, query: {
  cabinetId?: string;
  category?: string;
  containerId?: string;
  cursor?: string;
  favorite?: boolean;
  limit: number;
  q: string;
  roomId?: string;
  status?: "stored" | "lent" | "lost" | "discarded" | "donated" | "wishlist";
  tag?: string;
}): Promise<{
  hasMore: boolean;
  items: {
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
  mode: "empty" | "fuzzy" | "hybrid" | "keyword";
  nextCursor: string | null;
  suggestions: string[];
  usedAI: boolean;
}>;
```

家庭作用域内关键词检索（命中补水 + 过滤 + 游标分页 + 建议词）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### query

共享 `SearchQuery`。

###### cabinetId?

`string` = `...`

按柜体筛选。

###### category?

`string` = `...`

按分类筛选。

###### containerId?

`string` = `...`

按容器筛选。

###### cursor?

`string` = `...`

上一页返回的游标。

###### favorite?

`boolean` = `...`

只看收藏（成员级）。

###### limit

`number` = `...`

每页条数（1–50，默认 20）。

###### q

`string` = `...`

关键词（1–200 字符，必填）。

###### roomId?

`string` = `...`

按房间筛选。

###### status?

`"stored"` \| `"lent"` \| `"lost"` \| `"discarded"` \| `"donated"` \| `"wishlist"` = `...`

按状态筛选。

###### tag?

`string` = `...`

按标签筛选。

#### Returns

`Promise`\<\{
  `hasMore`: `boolean`;
  `items`: \{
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
  `mode`: `"empty"` \| `"fuzzy"` \| `"hybrid"` \| `"keyword"`;
  `nextCursor`: `string` \| `null`;
  `suggestions`: `string`[];
  `usedAI`: `boolean`;
\}\>

共享 `SearchResponse`；零结果 mode=empty，不伪造。

***

### suggest()

```ts
suggest(
   scope: FamilyScope, 
   q: string, 
   limit?: number
): Promise<readonly SearchSuggestion[]>;
```

建议词（`GET /search/suggest`）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### q

`string`

前缀/关键词。

##### limit?

`number` = `5`

#### Returns

`Promise`\<readonly `SearchSuggestion`[]\>

≤5 条建议。
