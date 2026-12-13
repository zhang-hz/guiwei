# Variable: ChallengeState

```ts
const ChallengeState: ZodEnum<{
  consumed: "consumed";
  credential_duplicate: "credential_duplicate";
  expired: "expired";
  not_found: "not_found";
  purpose_mismatch: "purpose_mismatch";
  verify_failed: "verify_failed";
}>;
```

WebAuthn 挑战失败分类（仅 `AUTH_CHALLENGE_INVALID` 携带）。

前端据此决定是否值得换一张新挑战重试；`verify_failed` 与 `credential_duplicate`
属于确定性失败，换新挑战不会改变结果。
