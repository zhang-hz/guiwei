# Class: AiCapabilityService

AI 能力服务。

## Constructors

### Constructor

```ts
new AiCapabilityService(options: AiCapabilityServiceOptions): AiCapabilityService;
```

#### Parameters

##### options

[`AiCapabilityServiceOptions`](../interfaces/AiCapabilityServiceOptions.md)

#### Returns

`AiCapabilityService`

## Methods

### find()

```ts
find(
   scope: FamilyScope, 
   availability: AiAvailability, 
   input: {
  filters?: Readonly<Record<string, unknown>>;
  limit: number;
  q: string;
}
): Promise<{
  answer: string | null;
  fallback: "keyword" | null;
  mode: "empty" | "fuzzy" | "hybrid" | "keyword";
  query: {
     confidence: number;
     filters: Record<string, unknown>;
     intent: string;
     keywords: string[];
     usedAI: boolean;
  };
  results: {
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
  suggestions: string[];
}>;
```

AI 找物：解析查询 → AI 关键词召回 → 一句话答案。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### availability

[`AiAvailability`](../interfaces/AiAvailability.md)

三层可用性。

##### input

共享 `AiSearchRequest`。

###### filters?

`Readonly`\<`Record`\<`string`, `unknown`\>\>

###### limit

`number`

###### q

`string`

#### Returns

`Promise`\<\{
  `answer`: `string` \| `null`;
  `fallback`: `"keyword"` \| `null`;
  `mode`: `"empty"` \| `"fuzzy"` \| `"hybrid"` \| `"keyword"`;
  `query`: \{
     `confidence`: `number`;
     `filters`: `Record`\<`string`, `unknown`\>;
     `intent`: `string`;
     `keywords`: `string`[];
     `usedAI`: `boolean`;
  \};
  `results`: \{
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
  `suggestions`: `string`[];
\}\>

共享 `AiSearchResponse`（`query.usedAI=true`、`fallback=null`）；零命中是真实 AI 结果。

#### Throws

[AiDomainError](AiDomainError.md) 403 未授予、429 配额/限流、503 AI 不可用/Provider 失败/输出非法。

***

### recognize()

```ts
recognize(
   scope: FamilyScope, 
   availability: AiAvailability, 
   input: {
  fileId: string;
  hint?: string | null;
}
): Promise<{
  draft:   | {
     category: string | null;
     color: string | null;
     confidence: number;
     locationSuggestion:   | {
        cabinetId: string | null;
        roomId: string | null;
      }
        | null;
     modelSuggestion:   | {
        modelId: string;
        revision: number;
      }
        | null;
     name: string | null;
     packaging:   | {
        base: string;
        inner: string;
        level: "outer" | "inner" | "base";
        outer: string;
        perInner: number;
        perOuter: number;
      }
        | null;
     sizeCm: number[] | null;
     specs: {
        label: string;
        value: string;
     }[];
     tags: string[];
     warnings: string[];
   }
     | null;
  fallback: "manual" | null;
  mode: "draft" | "disabled" | "degraded";
  usedAI: boolean;
}>;
```

拍照识别（add_item）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### availability

[`AiAvailability`](../interfaces/AiAvailability.md)

三层可用性。

##### input

共享 `RecognizeRequest`。

###### fileId

`string`

###### hint?

`string` \| `null`

#### Returns

`Promise`\<\{
  `draft`:   \| \{
     `category`: `string` \| `null`;
     `color`: `string` \| `null`;
     `confidence`: `number`;
     `locationSuggestion`:   \| \{
        `cabinetId`: `string` \| `null`;
        `roomId`: `string` \| `null`;
      \}
        \| `null`;
     `modelSuggestion`:   \| \{
        `modelId`: `string`;
        `revision`: `number`;
      \}
        \| `null`;
     `name`: `string` \| `null`;
     `packaging`:   \| \{
        `base`: `string`;
        `inner`: `string`;
        `level`: `"outer"` \| `"inner"` \| `"base"`;
        `outer`: `string`;
        `perInner`: `number`;
        `perOuter`: `number`;
      \}
        \| `null`;
     `sizeCm`: `number`[] \| `null`;
     `specs`: \{
        `label`: `string`;
        `value`: `string`;
     \}[];
     `tags`: `string`[];
     `warnings`: `string`[];
   \}
     \| `null`;
  `fallback`: `"manual"` \| `null`;
  `mode`: `"draft"` \| `"disabled"` \| `"degraded"`;
  `usedAI`: `boolean`;
\}\>

真实识别草稿（`mode=draft`、`usedAI=true`、`draft` 非空）。

#### Throws

[AiDomainError](AiDomainError.md) 403 未授予、429 配额/限流、503 AI 不可用/Provider 失败/输出非法、404 照片不可读。
