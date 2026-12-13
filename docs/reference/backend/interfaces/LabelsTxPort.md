# Interface: LabelsTxPort

创建路径接入端口。

## Methods

### ensureNamespace()

```ts
ensureNamespace(tx: {
  query: QueryFn;
}, familyId: string): Promise<{
  prefix: string;
}>;
```

在调用方事务内确保家庭命名空间（新建家庭）。

#### Parameters

##### tx

调用方事务（家庭创建为系统作用域）。

###### query

[`QueryFn`](../type-aliases/QueryFn.md)

##### familyId

`string`

家庭 id。

#### Returns

`Promise`\<\{
  `prefix`: `string`;
\}\>

家庭 4 位前缀。

***

### issueAndBind()

```ts
issueAndBind(tx: Tx, input: LabelsIssueAndBindInput): Promise<{
  code: string;
  codeId: string;
  serial: number;
}>;
```

在调用方事务内发码并绑定（唯一发码内核）。

#### Parameters

##### tx

[`Tx`](Tx.md)

调用方事务。

##### input

[`LabelsIssueAndBindInput`](LabelsIssueAndBindInput.md)

家庭/实体/来源/操作者。

#### Returns

`Promise`\<\{
  `code`: `string`;
  `codeId`: `string`;
  `serial`: `number`;
\}\>

新码 id 与码串。

#### Throws

LabelDomainError 409 `CODE_SPACE_EXHAUSTED`：序列耗尽（调用方事务回滚）。
