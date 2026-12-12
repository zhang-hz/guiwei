# Interface: MigrationFile

单条迁移脚本。

## Properties

### checksum

```ts
readonly checksum: string;
```

归一化换行后的 SHA-256 校验和（十六进制）。

***

### conditional

```ts
readonly conditional: boolean;
```

是否属于条件迁移。

***

### content

```ts
readonly content: string;
```

脚本正文（换行已归一化为 `\n`）。

***

### fileName

```ts
readonly fileName: string;
```

完整文件名。

***

### name

```ts
readonly name: string;
```

文件名中的 slug，如 `extensions`。

***

### version

```ts
readonly version: string;
```

四位版本号，如 `0001`。
