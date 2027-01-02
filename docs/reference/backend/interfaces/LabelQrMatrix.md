# Interface: LabelQrMatrix

QR 矩阵结果。

## Properties

### moduleCount

```ts
readonly moduleCount: number;
```

不含静区的模块数（37）。

***

### modules

```ts
readonly modules: Uint8Array;
```

行优先矩阵：1=深色模块、0=浅色（长度 = moduleCount²）。

***

### payloadBytes

```ts
readonly payloadBytes: number;
```

载荷 UTF-8 字节数。

***

### version

```ts
readonly version: number;
```

固定为 5。
