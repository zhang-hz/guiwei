# Interface: MockAiProviderOptions

Mock Provider 选项。

## Properties

### failWith?

```ts
readonly failWith?: "provider_error" | "rate_limited";
```

强制失败（测试失败分支）。

***

### invalidOutput?

```ts
readonly invalidOutput?: boolean;
```

输出非法 JSON（测试输出校验失败分支）。
