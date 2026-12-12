# Interface: ClayCompilerInput

编译器输入（版本期望不一致必须 fail-closed）。

## Properties

### color

```ts
readonly color: string;
```

编译期物品主色（palette/shade 派生基准）。

***

### dimsCm

```ts
readonly dimsCm: readonly [number, number, number];
```

编译期目标尺寸 cm。

***

### expected?

```ts
readonly expected?: {
  compilerVersion: string;
  irVersion: number;
  kitVersion: string;
  sandboxVersion: string;
};
```

期望版本向量（可选；缺省时不做 build-time 版本门，仍保留全部编译/几何检查）。

#### compilerVersion

```ts
readonly compilerVersion: string;
```

#### irVersion

```ts
readonly irVersion: number;
```

#### kitVersion

```ts
readonly kitVersion: string;
```

#### sandboxVersion

```ts
readonly sandboxVersion: string;
```

***

### seed

```ts
readonly seed: number;
```

物品确定性种子。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消/超时信号（触发时编译器杀死沙箱子进程组）。

***

### source

```ts
readonly source: string;
```

原始 TSX 源码。
