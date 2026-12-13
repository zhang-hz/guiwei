# Interface: ClayRenderResult

渲染结果。

## Properties

### derivativeKey

```ts
readonly derivativeKey: string;
```

`sha256(renderKey ∥ viewSetVersion ∥ rendererVersion ∥ platform)`。

***

### images

```ts
readonly images: readonly ClayRenderImage[];
```

***

### irHash

```ts
readonly irHash: string;
```

客户端 canonical IR 哈希（`sha256(canonicalJson(ir))`，键公式输入）。

***

### receipt

```ts
readonly receipt: ClayRenderReceipt;
```

***

### renderKey

```ts
readonly renderKey: string;
```

`sha256(irHash ∥ irVersion ∥ kitVersion ∥ presetVersion ∥ paletteHash)`。
