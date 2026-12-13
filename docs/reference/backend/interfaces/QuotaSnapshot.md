# Interface: QuotaSnapshot

配额快照。

## Properties

### quotaBytes

```ts
readonly quotaBytes: number;
```

家庭配额。

***

### remainingBytes

```ts
readonly remainingBytes: number;
```

剩余可上传字节（不小于 0）。

***

### reservedBytes

```ts
readonly reservedBytes: number;
```

open 会话预占。

***

### usedBytes

```ts
readonly usedBytes: number;
```

已提交文件占用。
