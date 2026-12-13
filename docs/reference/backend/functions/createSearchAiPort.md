# Function: createSearchAiPort()

```ts
function createSearchAiPort(search: SearchService, scope: FamilyScope): AiSearchPort;
```

为指定家庭作用域创建 AI 检索端口。

## Parameters

### search

[`SearchService`](../classes/SearchService.md)

检索服务。

### scope

[`FamilyScope`](../interfaces/FamilyScope.md)

家庭作用域（AI 请求所属家庭）。

## Returns

[`AiSearchPort`](../interfaces/AiSearchPort.md)

`AiSearchPort` 实现（与 `/search` 同源数据，不伪造命中）。
