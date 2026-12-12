# Interface: ZipEntry

ZIP 条目。

## Properties

### data

```ts
readonly data: Buffer;
```

字节内容。

***

### path

```ts
readonly path: string;
```

条目路径（相对路径，不含前导 `/` 与 `..`）。
