# Interface: SessionResolver

会话解析器接口；认证模块（authFamily）实现真实版本，本任务只提供占位/测试实现。

## Methods

### resolve()

```ts
resolve(input: {
  cookieHeader: string | undefined;
}): Promise<SessionContext | null>;
```

由请求头解析当前会话。

#### Parameters

##### input

Cookie 头（缺失时为 undefined）。

###### cookieHeader

`string` \| `undefined`

#### Returns

`Promise`\<[`SessionContext`](SessionContext.md) \| `null`\>

已认证会话；未登录/会话失效时 null。
