import type { Room } from "../data/model";

type Variant = "wardrobe" | "drawer" | "kitchen" | "bookshelf" | "shoe";

const VARIANTS: Record<string, Variant> = {
  "次卧衣柜": "wardrobe",
  "抽屉柜": "drawer",
  "厨房吊柜": "kitchen",
  书房书架: "bookshelf",
  玄关鞋柜: "shoe",
  wardrobe: "wardrobe",
  drawer: "drawer",
  kitchen: "kitchen",
  bookshelf: "bookshelf",
  shoe: "shoe",
};

export function variantForCabinet(name: string, template = ""): Variant {
  return VARIANTS[name] ?? VARIANTS[template] ?? "wardrobe";
}

export function variantForRoom(room: Room): Variant {
  switch (room.glyph) {
    case "shoe":
      return "shoe";
    case "kitchen":
      return "kitchen";
    case "bedroom":
      return "wardrobe";
    default:
      return "bookshelf";
  }
}

/** 轻量等距柜子插画（不占 WebGL，用于列表/房间卡片） */
export function IsoCabinet({
  variant = "wardrobe",
  tint = "#C9805C",
  className,
}: {
  variant?: Variant;
  tint?: string;
  className?: string;
}) {
  const light = `color-mix(in oklab, ${tint} 18%, #fffdf8)`;
  const mid = `color-mix(in oklab, ${tint} 32%, #fbf6ec)`;
  const dark = `color-mix(in oklab, ${tint} 52%, #6c5842)`;
  const interior = `color-mix(in oklab, ${tint} 12%, #fffaf1)`;

  const shelfLines = [52, 66, 80];
  const books = [
    { x: 34, h: 12, c: "#6F8199" },
    { x: 40, h: 15, c: "#D2A24C" },
    { x: 46.5, h: 13, c: "#B96A5C" },
    { x: 53, h: 16, c: "#7D8F72" },
    { x: 59.5, h: 12, c: "#9786A8" },
    { x: 66, h: 14, c: "#C08479" },
  ];

  return (
    <svg viewBox="0 0 120 120" className={className} aria-hidden="true">
      <ellipse cx="63" cy="101" rx="34" ry="7" fill="rgba(60,45,25,0.10)" />
      {/* 柜体右侧面 */}
      <path d="M82 34 100 20v58L82 92Z" fill={dark} opacity="0.9" />
      {/* 顶面 */}
      <path d="M26 34 44 20h56L82 34Z" fill={mid} />
      {/* 正面 */}
      <rect x="26" y="34" width="56" height="58" rx="4" fill={light} />
      <rect
        x="26"
        y="34"
        width="56"
        height="58"
        rx="4"
        fill="none"
        stroke="rgba(70,52,30,0.12)"
        strokeWidth="1"
      />
      <rect x="29.5" y="37.5" width="49" height="51" rx="2.6" fill={interior} />

      {variant === "wardrobe" && (
        <>
          <line x1="54" y1="38" x2="54" y2="88" stroke={mid} strokeWidth="1.4" />
          <rect x="31.5" y="39" width="21" height="48" rx="2" fill={light} opacity="0.95" />
          <rect x="55.5" y="39" width="21" height="48" rx="2" fill={light} opacity="0.95" />
          <line x1="32.5" y1="40.5" x2="32.5" y2="85.5" stroke="#fff" strokeOpacity="0.55" />
          <line x1="56.5" y1="40.5" x2="56.5" y2="85.5" stroke="#fff" strokeOpacity="0.55" />
          <rect x="48.5" y="60" width="2.2" height="8" rx="1.1" fill={dark} />
          <rect x="57.5" y="60" width="2.2" height="8" rx="1.1" fill={dark} />
        </>
      )}

      {variant === "drawer" && (
        <>
          {[40, 54.5, 69].map((y) => (
            <g key={y}>
              <rect x="31.5" y={y} width="45" height="11" rx="2.2" fill={mid} />
              <rect x="31.5" y={y} width="45" height="11" rx="2.2" fill="none" stroke="rgba(70,52,30,0.10)" />
              <rect x="47" y={y + 4.4} width="14" height="2.2" rx="1.1" fill={dark} />
            </g>
          ))}
        </>
      )}

      {variant === "kitchen" && (
        <>
          {shelfLines.map((y) => (
            <line key={y} x1="30" y1={y} x2="78" y2={y} stroke={mid} strokeWidth="1.6" />
          ))}
          {[
            { x: 36, y: 61, c: "#D2A24C", r: 3.4 },
            { x: 45, y: 60.5, c: "#B96A5C", r: 3 },
            { x: 61, y: 76, c: "#7D8F72", r: 3.4 },
            { x: 70, y: 75.5, c: "#E3DACB", r: 3 },
            { x: 38, y: 87, c: "#C08479", r: 3.2 },
          ].map((jar, i) => (
            <circle key={i} cx={jar.x} cy={jar.y} r={jar.r} fill={jar.c} opacity="0.9" />
          ))}
          <rect x="56" y="45" width="9" height="16" rx="2" fill="#6F8199" opacity="0.85" />
          <rect x="67" y="49" width="7" height="12" rx="2" fill="#B98A6A" opacity="0.85" />
        </>
      )}

      {variant === "bookshelf" && (
        <>
          {shelfLines.map((y) => (
            <line key={y} x1="30" y1={y} x2="78" y2={y} stroke={mid} strokeWidth="1.6" />
          ))}
          <line x1="30" y1="52" x2="78" y2="52" stroke={mid} strokeWidth="1.6" />
          {books.map((book, i) => (
            <rect
              key={i}
              x={book.x}
              y={52 - book.h}
              width="5.2"
              height={book.h}
              rx="1"
              fill={book.c}
              opacity="0.92"
            />
          ))}
          <rect x="34" y="55.5" width="13" height="9" rx="1.6" fill="#B98A6A" opacity="0.85" />
          <rect x="50" y="55.5" width="8" height="9" rx="1.6" fill="#9786A8" opacity="0.85" />
          <circle cx="68" cy="83" r="5.6" fill="#5F7A62" />
          <rect x="64.6" y="82" width="6.8" height="6" rx="1.4" fill="#C9805C" />
        </>
      )}

      {variant === "shoe" && (
        <>
          {shelfLines.map((y) => (
            <line key={y} x1="30" y1={y} x2="78" y2={y} stroke={mid} strokeWidth="1.6" />
          ))}
          {[
            { x: 33, y: 47, c: "#F1ECE2" },
            { x: 45, y: 47, c: "#4E4B47" },
            { x: 58, y: 47, c: "#8E9AA6" },
            { x: 69, y: 47, c: "#C9805C" },
            { x: 34, y: 61, c: "#D8C9A8" },
            { x: 47, y: 61, c: "#7D8F72" },
            { x: 60, y: 61, c: "#F1ECE2" },
            { x: 70, y: 61, c: "#D2A24C" },
          ].map((shoe, i) => (
            <g key={i}>
              <rect x={shoe.x} y={shoe.y} width="9" height="3.2" rx="1.6" fill={shoe.c} opacity="0.95" />
              <rect x={shoe.x + 1.2} y={shoe.y - 2.4} width="6.4" height="3.4" rx="1.6" fill={shoe.c} opacity="0.9" />
            </g>
          ))}
        </>
      )}

      {/* 底部踢脚线 */}
      <rect x="26" y="88" width="56" height="4" rx="1.6" fill={mid} />
      <rect x="26" y="34" width="56" height="2" rx="1" fill="#fff" opacity="0.28" />
    </svg>
  );
}
