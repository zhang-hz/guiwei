# Interface: ClayConfirmationPlan

确认绑定计划（与目录发布分离）。

## Properties

### binding

```ts
readonly binding: {
  displayDimsCm: readonly [number, number, number];
  itemId: string | null;
  primaryColor: string;
  rotationY: number;
};
```

物品绑定参数。

#### displayDimsCm

```ts
readonly displayDimsCm: readonly [number, number, number];
```

#### itemId

```ts
readonly itemId: string | null;
```

#### primaryColor

```ts
readonly primaryColor: string;
```

#### rotationY

```ts
readonly rotationY: number;
```

***

### evidence

```ts
readonly evidence: ClayEvaluationEvidence;
```

评价证据身份。

***

### kind

```ts
readonly kind: "confirm_usage";
```

计划类别。

***

### publishesCatalog

```ts
readonly publishesCatalog: false;
```

明确不触发目录发布。

***

### requiresPublication

```ts
readonly requiresPublication: false;
```

不要求目录发布作为前置。

***

### revision

```ts
readonly revision: number;
```

候选 revision。

***

### runId

```ts
readonly runId: string;
```

Run id。
