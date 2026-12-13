# Function: createAiUsageService()

```ts
function createAiUsageService(options: {
  now?: () => Date;
  uow: UnitOfWork;
}): AiUsageService;
```

创建 AI 用量服务。

## Parameters

### options

事务边界与时钟。

#### now?

() => `Date`

#### uow

[`UnitOfWork`](../interfaces/UnitOfWork.md)

## Returns

[`AiUsageService`](../classes/AiUsageService.md)

用量服务。
