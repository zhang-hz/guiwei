# Variable: ClayMaterial

```ts
const ClayMaterial: ZodObject<{
  color: ZodString;
  emissive: ZodOptional<ZodString>;
  emissiveIntensity: ZodOptional<ZodNumber>;
  flat: ZodOptional<ZodBoolean>;
  metalness: ZodDefault<ZodNumber>;
  opacity: ZodOptional<ZodNumber>;
  roughness: ZodDefault<ZodNumber>;
}, $strict>;
```

材质：clay 统一哑光；语义色由 IR palette 提供。
