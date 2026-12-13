# Interface: ModelIndexEntry

请求内模型索引条目。

## Properties

### code

```ts
readonly code: string;
```

本次请求内有效的短码（`M001` 起）。

***

### description

```ts
readonly description: string;
```

简介原文；无简介为空串。

***

### modelId

```ts
readonly modelId: string;
```

模型 id。

***

### name

```ts
readonly name: string;
```

展示名。

***

### normalizedDescription

```ts
readonly normalizedDescription: string;
```

规范化简介，用于包含匹配。

***

### normalizedName

```ts
readonly normalizedName: string;
```

规范化名称（去空白、全角/半角与大小写归一），用于去重与名称匹配。

***

### normalizedTags

```ts
readonly normalizedTags: readonly string[];
```

规范化标签，用于包含匹配。

***

### revisionDigest

```ts
readonly revisionDigest: string;
```

当前发布 revision 内容摘要。

***

### scope

```ts
readonly scope: "family" | "system";
```

作用域；同名去重后系统模型优先。

***

### tags

```ts
readonly tags: readonly string[];
```

标签原文。
