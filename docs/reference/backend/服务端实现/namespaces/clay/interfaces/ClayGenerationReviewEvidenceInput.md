# Interface: ClayGenerationReviewEvidenceInput

评价证据摘要（写入候选 revision 评价摘要的最小结构）。

## Properties

### callVersion?

```ts
readonly callVersion?: string;
```

调用版本（可用时）。

***

### criticalDefects?

```ts
readonly criticalDefects?: readonly {
  kind: string;
  message: string;
}[];
```

关键缺陷（不可抵消）。

***

### decision?

```ts
readonly decision?: "approved" | "rejected" | "changes_requested";
```

评价结论（可用时）。

***

### evidence?

```ts
readonly evidence?: Readonly<Record<string, unknown>>;
```

目标快照/内容/图片/规则证据身份。

***

### issues?

```ts
readonly issues?: readonly string[];
```

结构化问题（可用时）。

***

### notes?

```ts
readonly notes?: string;
```

备注（可用时）。

***

### score?

```ts
readonly score?: number;
```

综合评分 0–1（可用时）。

***

### unavailable

```ts
readonly unavailable: boolean;
```

是否不可用（Provider 缺失/超时/图片/输出非法）。
