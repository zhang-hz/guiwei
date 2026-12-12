# Interface: CatalogMetrics

模型目录统计（目录是当前态查询，无目录条目表）。

## Properties

### byStatus

```ts
readonly byStatus: Readonly<Record<string, number>>;
```

按派生发布状态计数（`published`/`draft`）。

***

### entries

```ts
readonly entries: number;
```

可见模型总数（system + 本家庭，含草稿）。

***

### placeholderRate

```ts
readonly placeholderRate: number;
```

系统模型占位类别占比（0–1）。
