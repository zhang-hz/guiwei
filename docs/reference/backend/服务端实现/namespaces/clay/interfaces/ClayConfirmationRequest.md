# Interface: ClayConfirmationRequest

确认绑定请求（用户明确确认后由模型域事务执行）。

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

物品绑定参数（实例参数不写回 IR）。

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

### conclusion

```ts
readonly conclusion: ClayEvaluationConclusion;
```

评价结论。

***

### evaluation

```ts
readonly evaluation: ClayEvaluationEvidence;
```

评价证据（status=ok）。

***

### expectedSourceHash

```ts
readonly expectedSourceHash: string;
```

期望 Source 哈希。

***

### expectedWorkspaceVersion

```ts
readonly expectedWorkspaceVersion: number;
```

期望工作区版本。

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

生产 Run id。
