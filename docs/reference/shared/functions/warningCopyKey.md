# Function: warningCopyKey()

```ts
function warningCopyKey(code: 
  | "CAPACITY_CHANGE"
  | "STACK_STABILITY"
  | "READABILITY"
  | "MODEL_FALLBACK_PREVIOUS"
  | "CATALOG_DEGRADED"
  | "AI_DEGRADED"
  | "LABEL_TEXT_TRUNCATED"
  | "LABEL_TEXT_HIDDEN"
  | "LABEL_FONT_TOO_SMALL"
  | "LABEL_FAMILY_NAME_VISIBLE"): 
  | "warnings.CAPACITY_CHANGE"
  | "warnings.STACK_STABILITY"
  | "warnings.READABILITY"
  | "warnings.MODEL_FALLBACK_PREVIOUS"
  | "warnings.CATALOG_DEGRADED"
  | "warnings.AI_DEGRADED"
  | "warnings.LABEL_TEXT_TRUNCATED"
  | "warnings.LABEL_TEXT_HIDDEN"
  | "warnings.LABEL_FONT_TOO_SMALL"
  | "warnings.LABEL_FAMILY_NAME_VISIBLE";
```

返回警告码对应的前端文案 key。

## Parameters

### code

  \| `"CAPACITY_CHANGE"`
  \| `"STACK_STABILITY"`
  \| `"READABILITY"`
  \| `"MODEL_FALLBACK_PREVIOUS"`
  \| `"CATALOG_DEGRADED"`
  \| `"AI_DEGRADED"`
  \| `"LABEL_TEXT_TRUNCATED"`
  \| `"LABEL_TEXT_HIDDEN"`
  \| `"LABEL_FONT_TOO_SMALL"`
  \| `"LABEL_FAMILY_NAME_VISIBLE"`

警告码。

## Returns

  \| `"warnings.CAPACITY_CHANGE"`
  \| `"warnings.STACK_STABILITY"`
  \| `"warnings.READABILITY"`
  \| `"warnings.MODEL_FALLBACK_PREVIOUS"`
  \| `"warnings.CATALOG_DEGRADED"`
  \| `"warnings.AI_DEGRADED"`
  \| `"warnings.LABEL_TEXT_TRUNCATED"`
  \| `"warnings.LABEL_TEXT_HIDDEN"`
  \| `"warnings.LABEL_FONT_TOO_SMALL"`
  \| `"warnings.LABEL_FAMILY_NAME_VISIBLE"`

固定形如 `warnings.<CODE>` 的 i18n key。
