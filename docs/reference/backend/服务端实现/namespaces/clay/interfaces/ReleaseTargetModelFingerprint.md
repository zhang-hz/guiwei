# Interface: ReleaseTargetModelFingerprint

目标环境系统集投影项：用于计划摘要（不写入发行物）。

## Properties

### currentRevisionDigest

```ts
readonly currentRevisionDigest: string | null;
```

当前 revision 内容摘要。

***

### id

```ts
readonly id: string;
```

模型 id。

***

### metadata

```ts
readonly metadata: {
  category: string | null;
  coverAssetDigest: string | null;
  description: string | null;
  name: string;
  tags: string[];
};
```

元数据摘要。

#### category

```ts
category: string | null;
```

分类。

#### coverAssetDigest

```ts
coverAssetDigest: string | null;
```

封面资产摘要；为空时目录使用当前 revision hero。

#### description

```ts
description: string | null;
```

简介。

#### name

```ts
name: string;
```

展示名（1–80 字符）。

#### tags

```ts
tags: string[];
```

标签（≤20 个）。

***

### publishedAt

```ts
readonly publishedAt: string | null;
```

当前指针是否存在。

***

### scope

```ts
readonly scope: "system";
```

目标环境状态（系统作用域模型总是 system；保留字段便于表述）。

***

### version

```ts
readonly version: number;
```

模型乐观锁版本（任何状态写入都会推进，用于计划过期检测）。
