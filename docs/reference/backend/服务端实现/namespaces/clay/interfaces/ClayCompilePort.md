# Interface: ClayCompilePort

编译端口（生产=独立子进程；测试=内存假实现）。

## Properties

### version

```ts
readonly version: string;
```

编译器版本（用于 revision 版本向量与期望校验）。

## Methods

### compile()

```ts
compile(input: ClayCompilerInput): Promise<ClayCompileOutcome>;
```

编译受限 TSX 源码为 IR。

#### Parameters

##### input

[`ClayCompilerInput`](ClayCompilerInput.md)

源码与版本期望。

#### Returns

`Promise`\<[`ClayCompileOutcome`](../type-aliases/ClayCompileOutcome.md)\>

成功产物或结构化失败；不得返回半成品。
