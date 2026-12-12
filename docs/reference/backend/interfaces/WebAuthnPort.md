# Interface: WebAuthnPort

WebAuthn 端口。

## Methods

### createAuthenticationOptions()

```ts
createAuthenticationOptions(input: {
  allowCredentialIds: string[];
  challenge: string;
  rpId: string;
}): Promise<Record<string, unknown>>;
```

生成登录选项。

#### Parameters

##### input

期望挑战与可选 allowCredentials（base64url 列表）。

###### allowCredentialIds

`string`[]

###### challenge

`string`

###### rpId

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

`PublicKeyCredentialRequestOptionsJSON`。

#### Throws

WebAuthnOptionsError 库输出挑战与传入值不一致（编码回归）。

***

### createRegistrationOptions()

```ts
createRegistrationOptions(input: {
  challenge: string;
  excludeCredentialIds: string[];
  rpId: string;
  rpName: string;
  userDisplayName: string;
  userHandle: Uint8Array;
  userName: string;
}): Promise<Record<string, unknown>>;
```

生成注册选项。

#### Parameters

##### input

用户名、用户句柄、挑战与可选排除凭据。

###### challenge

`string`

###### excludeCredentialIds

`string`[]

###### rpId

`string`

###### rpName

`string`

###### userDisplayName

`string`

###### userHandle

`Uint8Array`

###### userName

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

可下发给浏览器的 `PublicKeyCredentialCreationOptionsJSON`。

#### Throws

WebAuthnOptionsError 库输出挑战与传入值不一致（编码回归）。

***

### verifyAuthentication()

```ts
verifyAuthentication(input: {
  credential: Record<string, unknown>;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
  storedCredential: {
     counter: number;
     id: string;
     publicKey: Buffer;
     transports: string[];
  };
}): Promise<VerifiedAuthentication>;
```

校验断言凭据。

#### Parameters

##### input

浏览器凭据 JSON、期望挑战/Origin/RP ID 与已存公钥。

###### credential

`Record`\<`string`, `unknown`\>

###### expectedChallenge

`string`

###### expectedOrigin

`string`

###### expectedRpId

`string`

###### storedCredential

\{
  `counter`: `number`;
  `id`: `string`;
  `publicKey`: `Buffer`;
  `transports`: `string`[];
\}

###### storedCredential.counter

`number`

###### storedCredential.id

`string`

###### storedCredential.publicKey

`Buffer`

###### storedCredential.transports

`string`[]

#### Returns

`Promise`\<[`VerifiedAuthentication`](VerifiedAuthentication.md)\>

新计数器。

#### Throws

WebAuthnVerificationError 校验失败；原因供日志与重试分类使用。

***

### verifyRegistration()

```ts
verifyRegistration(input: {
  credential: Record<string, unknown>;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): Promise<VerifiedRegistration>;
```

校验注册凭据。

#### Parameters

##### input

浏览器凭据 JSON 与期望挑战/Origin/RP ID。

###### credential

`Record`\<`string`, `unknown`\>

###### expectedChallenge

`string`

###### expectedOrigin

`string`

###### expectedRpId

`string`

#### Returns

`Promise`\<[`VerifiedRegistration`](VerifiedRegistration.md)\>

落库材料。

#### Throws

WebAuthnVerificationError 校验失败；原因供日志与重试分类使用。
