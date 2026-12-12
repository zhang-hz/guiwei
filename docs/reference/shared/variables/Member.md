# Variable: Member

```ts
const Member: ZodObject<{
  aiEnabled: ZodBoolean;
  color: ZodString;
  displayName: ZodString;
  id: ZodString;
  initial: ZodString;
  isSelf: ZodBoolean;
  joinedAt: ZodISODateTime;
  nickname: ZodNullable<ZodString>;
  role: ZodEnum<{
     admin: "admin";
     editor: "editor";
     owner: "owner";
     viewer: "viewer";
  }>;
  userId: ZodString;
}, $strip>;
```

家庭成员。
