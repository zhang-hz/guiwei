# Interface: ClayDraftPort

草稿端口：唯一写候选 revision 的出口。

## Methods

### createDraft()

```ts
createDraft(input: ClayDraftCreateInput): Promise<ClayDraftResult>;
```

创建草稿 revision。

#### Parameters

##### input

[`ClayDraftCreateInput`](ClayDraftCreateInput.md)

#### Returns

`Promise`\<[`ClayDraftResult`](ClayDraftResult.md)\>

***

### reviseDraft()

```ts
reviseDraft(input: ClayDraftReviseInput): Promise<ClayDraftResult>;
```

基于已有 revision 创建新草稿 revision。

#### Parameters

##### input

[`ClayDraftReviseInput`](ClayDraftReviseInput.md)

#### Returns

`Promise`\<[`ClayDraftResult`](ClayDraftResult.md)\>
