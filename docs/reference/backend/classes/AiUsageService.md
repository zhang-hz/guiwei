# Class: AiUsageService

用量与配额服务。

## Constructors

### Constructor

```ts
new AiUsageService(options: {
  now?: () => Date;
  uow: UnitOfWork;
}): AiUsageService;
```

#### Parameters

##### options

###### now?

() => `Date`

###### uow

[`UnitOfWork`](../interfaces/UnitOfWork.md)

#### Returns

`AiUsageService`

## Methods

### snapshot()

```ts
snapshot(scope: FamilyScope, availability: AiAvailability): Promise<{
  byCapability: {
     capability:   | "model.review"
        | "add_item"
        | "complete_item"
        | "storage_advice"
        | "find.parse"
        | "find.answer"
        | "web.search"
        | "model.author"
        | "system.memory";
     quota: number;
     remaining: number;
     used: number;
  }[];
  byMember?: {
     displayName: string;
     memberId: string;
     used: number;
  }[];
  enabled: boolean;
  memberAvailable: boolean;
  periodEnd: string;
  periodStart: string;
  resetAt: string;
}>;
```

读取家庭 AI 用量与配额快照（不做 AI 调用）。

#### Parameters

##### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域。

##### availability

[`AiAvailability`](../interfaces/AiAvailability.md)

三层可用性。

#### Returns

`Promise`\<\{
  `byCapability`: \{
     `capability`:   \| `"model.review"`
        \| `"add_item"`
        \| `"complete_item"`
        \| `"storage_advice"`
        \| `"find.parse"`
        \| `"find.answer"`
        \| `"web.search"`
        \| `"model.author"`
        \| `"system.memory"`;
     `quota`: `number`;
     `remaining`: `number`;
     `used`: `number`;
  \}[];
  `byMember?`: \{
     `displayName`: `string`;
     `memberId`: `string`;
     `used`: `number`;
  \}[];
  `enabled`: `boolean`;
  `memberAvailable`: `boolean`;
  `periodEnd`: `string`;
  `periodStart`: `string`;
  `resetAt`: `string`;
\}\>

共享 `AiUsageResponse` DTO。
