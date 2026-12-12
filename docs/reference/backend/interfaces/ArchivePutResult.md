# Interface: ArchivePutResult

归档写入结果。

## Properties

### fileId

```ts
readonly fileId: string;
```

文件 id。

***

### reused

```ts
readonly reused: boolean;
```

是否复用了同家庭既有归档（同内容）。

***

### sha256Hex

```ts
readonly sha256Hex: string;
```

内容 sha256（小写十六进制）。

***

### sizeBytes

```ts
readonly sizeBytes: number;
```

字节数。
