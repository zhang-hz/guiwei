# Interface: VerifiedAuthentication

登录凭据材料（更新计数器与 UV 结果）。

## Properties

### newCounter

```ts
newCounter: number;
```

新签名计数器（用于防克隆）。

***

### userVerified

```ts
userVerified: boolean;
```

认证器是否完成用户验证；严格 UV 路径下必须为 true。
