import type { ReactNode } from "react";

export type IconName =
  | "home"
  | "grid"
  | "sparkle"
  | "users"
  | "mic"
  | "plus"
  | "minus"
  | "camera"
  | "chevronRight"
  | "chevronLeft"
  | "chevronDown"
  | "chevronUp"
  | "close"
  | "more"
  | "check"
  | "box"
  | "tag"
  | "pin"
  | "palette"
  | "ruler"
  | "scan"
  | "cube"
  | "list"
  | "door"
  | "drawer"
  | "wand"
  | "bell"
  | "lock"
  | "faceid"
  | "qr"
  | "arrowUpRight"
  | "share"
  | "trash"
  | "pencil"
  | "history"
  | "clock"
  | "calendar"
  | "star"
  | "move"
  | "layers"
  | "sliders"
  | "sun"
  | "moon"
  | "globe"
  | "shield"
  | "download"
  | "upload"
  | "image"
  | "search"
  | "folder"
  | "external"
  | "wave"
  | "house"
  | "arrowRight"
  | "sparkles"
  | "chevronExpand"
  | "printer"
  | "copy";

const P: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M4.2 10.7 12 4.3l7.8 6.4V19a1.4 1.4 0 0 1-1.4 1.4h-4.1v-5.6H9.7v5.6H5.6A1.4 1.4 0 0 1 4.2 19z" />
    </>
  ),
  house: (
    <>
      <path d="M3.8 10.8 12 4l8.2 6.8" />
      <path d="M5.6 9.6V19a1.2 1.2 0 0 0 1.2 1.2h10.4A1.2 1.2 0 0 0 18.4 19V9.6" />
      <path d="M9.8 20.2v-5.4h4.4v5.4" />
    </>
  ),
  grid: (
    <>
      <rect x="3.8" y="3.8" width="7" height="7" rx="2.2" />
      <rect x="13.2" y="3.8" width="7" height="7" rx="2.2" />
      <rect x="3.8" y="13.2" width="7" height="7" rx="2.2" />
      <rect x="13.2" y="13.2" width="7" height="7" rx="2.2" />
    </>
  ),
  sparkle: (
    <>
      <path d="M12 3.2c.5 4.4 2.4 6.3 6.8 6.8-4.4.5-6.3 2.4-6.8 6.8-.5-4.4-2.4-6.3-6.8-6.8 4.4-.5 6.3-2.4 6.8-6.8Z" />
      <path d="M18.6 15.2c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5Z" />
    </>
  ),
  sparkles: (
    <>
      <path d="M11 3.6c.4 3.4 1.9 4.9 5.3 5.3-3.4.4-4.9 1.9-5.3 5.3-.4-3.4-1.9-4.9-5.3-5.3 3.4-.4 4.9-1.9 5.3-5.3Z" />
      <path d="M17.8 13.2c.25 2.1 1.2 3.05 3.3 3.3-2.1.25-3.05 1.2-3.3 3.3-.25-2.1-1.2-3.05-3.3-3.3 2.1-.25 3.05-1.2 3.3-3.3Z" />
    </>
  ),
  users: (
    <>
      <circle cx="9.2" cy="8.6" r="3.3" />
      <path d="M3.6 19.4c.6-3 2.9-4.7 5.6-4.7s5 1.7 5.6 4.7" />
      <path d="M15.6 5.8a3 3 0 0 1 .2 5.6" />
      <path d="M16.6 14.9c2 .5 3.4 2 3.8 4.2" />
    </>
  ),
  mic: (
    <>
      <rect x="9.1" y="3.4" width="5.8" height="10" rx="2.9" />
      <path d="M5.8 11.6a6.2 6.2 0 0 0 12.4 0" />
      <path d="M12 17.8v3" />
    </>
  ),
  plus: (
    <>
      <path d="M12 5.2v13.6M5.2 12h13.6" />
    </>
  ),
  minus: <path d="M5.2 12h13.6" />,
  camera: (
    <>
      <path d="M4.4 8.6A1.8 1.8 0 0 1 6.2 6.8h1.5l1.1-1.6h5.4l1.1 1.6h1.5a1.8 1.8 0 0 1 1.8 1.8v8.2a1.8 1.8 0 0 1-1.8 1.8H6.2a1.8 1.8 0 0 1-1.8-1.8Z" />
      <circle cx="12" cy="12.6" r="3.3" />
    </>
  ),
  chevronRight: <path d="m9.4 5.6 6.2 6.4-6.2 6.4" />,
  chevronLeft: <path d="M14.6 5.6 8.4 12l6.2 6.4" />,
  chevronDown: <path d="m5.6 9.4 6.4 6.2 6.4-6.2" />,
  chevronUp: <path d="m5.6 14.6 6.4-6.2 6.4 6.2" />,
  chevronExpand: <path d="m8 9.5 4-4 4 4M8 14.5l4 4 4-4" />,
  close: <path d="M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8" />,
  more: (
    <>
      <circle cx="5.6" cy="12" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="18.4" cy="12" r="1.35" fill="currentColor" stroke="none" />
    </>
  ),
  check: <path d="m4.8 12.4 4.6 4.6 9.8-9.8" />,
  box: (
    <>
      <path d="M4.2 7.6 12 3.8l7.8 3.8v8.8L12 20.2 4.2 16.4Z" />
      <path d="M4.2 7.6 12 11.4l7.8-3.8M12 11.4v8.8" />
    </>
  ),
  tag: (
    <>
      <path d="M4.2 12.2V5.4a1.2 1.2 0 0 1 1.2-1.2h6.8l7.6 7.6a1.4 1.4 0 0 1 0 2l-5.6 5.6a1.4 1.4 0 0 1-2 0Z" />
      <circle cx="8.6" cy="8.6" r="1.2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21c4.2-4.4 6.3-7.8 6.3-10.4A6.3 6.3 0 0 0 5.7 10.6C5.7 13.2 7.8 16.6 12 21Z" />
      <circle cx="12" cy="10.4" r="2.3" />
    </>
  ),
  palette: (
    <>
      <path d="M12 3.4a8.6 8.6 0 1 0 0 17.2c1.2 0 2-.8 2-1.9 0-.9-.5-1.3-.5-2.1 0-1.1.8-1.9 2-1.9h1.3c2.2 0 3.8-1.5 3.8-3.7 0-4.3-3.9-7.6-8.6-7.6Z" />
      <circle cx="8.2" cy="9.4" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.4" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="15.8" cy="9.4" r="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  ruler: (
    <>
      <rect x="2.8" y="8.6" width="18.4" height="6.8" rx="1.8" transform="rotate(-12 12 12)" />
      <path d="M7 8.9v2.4M10.4 8.2v3M13.8 7.5v2.4M17.2 6.8v3" />
    </>
  ),
  scan: (
    <>
      <path d="M4 8.4V5.6A1.6 1.6 0 0 1 5.6 4h2.8M15.6 4h2.8A1.6 1.6 0 0 1 20 5.6v2.8M20 15.6v2.8a1.6 1.6 0 0 1-1.6 1.6h-2.8M8.4 20H5.6A1.6 1.6 0 0 1 4 18.4v-2.8" />
      <path d="M4.6 12h14.8" />
    </>
  ),
  cube: (
    <>
      <path d="M12 3.2 20 7.6v8.8L12 20.8 4 16.4V7.6Z" />
      <path d="M4 7.6 12 12l8-4.4M12 12v8.8" />
    </>
  ),
  list: (
    <>
      <path d="M9.4 6.4h10.2M9.4 12h10.2M9.4 17.6h10.2" />
      <circle cx="5" cy="6.4" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="5" cy="17.6" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  door: (
    <>
      <path d="M5 20.4V4.8a1.2 1.2 0 0 1 1.2-1.2h9.6A1.2 1.2 0 0 1 17 4.8v15.6" />
      <path d="M3.4 20.4h17.2" />
      <circle cx="14" cy="12.2" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  drawer: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.4" />
      <path d="M4 9.4h16M4 14.7h16" />
      <path d="M10 6.7h4M10 12.1h4M10 17.4h4" />
    </>
  ),
  wand: (
    <>
      <path d="m5 19 9.4-9.4" />
      <path d="M14.6 6.2 17 3.8M18.2 9.4l2.4-.4M15.6 2.8l-.4 2.4" />
      <path d="M15.6 6.8 12.4 3.6" />
    </>
  ),
  bell: (
    <>
      <path d="M6.2 16.8V11a5.8 5.8 0 0 1 11.6 0v5.8l1.6 1.8H4.6Z" />
      <path d="M10 20.2a2.2 2.2 0 0 0 4 0" />
    </>
  ),
  lock: (
    <>
      <rect x="4.6" y="10" width="14.8" height="10" rx="2.6" />
      <path d="M8 10V7.6a4 4 0 0 1 8 0V10" />
      <circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  faceid: (
    <>
      <path d="M4 8.4V5.6A1.6 1.6 0 0 1 5.6 4h2.8M15.6 4h2.8A1.6 1.6 0 0 1 20 5.6v2.8M20 15.6v2.8a1.6 1.6 0 0 1-1.6 1.6h-2.8M8.4 20H5.6A1.6 1.6 0 0 1 4 18.4v-2.8" />
      <path d="M8.6 9v2.2M15.4 9v2.2M12 9v3.2" />
      <path d="M9.2 15.4c.8.9 1.7 1.3 2.8 1.3s2-.4 2.8-1.3" />
    </>
  ),
  qr: (
    <>
      <rect x="3.8" y="3.8" width="6.2" height="6.2" rx="1.6" />
      <rect x="14" y="3.8" width="6.2" height="6.2" rx="1.6" />
      <rect x="3.8" y="14" width="6.2" height="6.2" rx="1.6" />
      <path d="M14 14h2.6v2.6H14zM17.6 17.6h2.6v2.6h-2.6z" />
    </>
  ),
  arrowUpRight: <path d="M6.4 17.6 17.6 6.4M8.6 6.4h9v9" />,
  arrowRight: <path d="M4.6 12h14.8M13 5.6l6.4 6.4L13 18.4" />,
  share: (
    <>
      <path d="M12 3.4v11" />
      <path d="m8.2 7 3.8-3.6L15.8 7" />
      <path d="M6.4 11.2H5.2a1.6 1.6 0 0 0-1.6 1.6v5.6a1.6 1.6 0 0 0 1.6 1.6h12.6a1.6 1.6 0 0 0 1.6-1.6v-5.6a1.6 1.6 0 0 0-1.6-1.6h-1.2" />
    </>
  ),
  trash: (
    <>
      <path d="M4.6 6.6h14.8" />
      <path d="M9.2 6.6V4.8a1 1 0 0 1 1-1h3.6a1 1 0 0 1 1 1v1.8" />
      <path d="M6.4 6.6 7.2 19a1.6 1.6 0 0 0 1.6 1.4h6.4a1.6 1.6 0 0 0 1.6-1.4l.8-12.4" />
      <path d="M10.2 10.6v6M13.8 10.6v6" />
    </>
  ),
  pencil: (
    <>
      <path d="m4.4 19.6 1.1-4.4L15.8 4.9a1.9 1.9 0 0 1 2.7 0l.6.6a1.9 1.9 0 0 1 0 2.7L8.8 18.5Z" />
      <path d="m13.8 6.9 3.3 3.3" />
    </>
  ),
  history: (
    <>
      <path d="M4.4 12a7.6 7.6 0 1 0 2.3-5.4" />
      <path d="M4 4.4v4.2h4.2" />
      <path d="M12 8.2V12l2.8 1.7" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.2" />
      <path d="M12 7.4V12l3.1 1.9" />
    </>
  ),
  /* 日期字段的空态 affordance：与 clock 区分（日历网格而不是表盘）。 */
  calendar: (
    <>
      <rect x="4" y="5.6" width="16" height="14.4" rx="2.4" />
      <path d="M4 10.2h16M8.4 3.8v3.4M15.6 3.8v3.4" />
      <path d="M8.2 13.6h2.4M13.4 13.6h2.4M8.2 16.8h2.4M13.4 16.8h2.4" />
    </>
  ),
  star: (
    <path d="m12 3.8 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8Z" />
  ),
  move: (
    <>
      <path d="M12 3.6v16.8M3.6 12h16.8" />
      <path d="m9.4 6.2 2.6-2.6 2.6 2.6M9.4 17.8l2.6 2.6 2.6-2.6M6.2 9.4 3.6 12l2.6 2.6M17.8 9.4l2.6 2.6-2.6 2.6" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.6 8.4 4.5L12 12.6 3.6 8.1Z" />
      <path d="m4.4 12.1 7.6 4.1 7.6-4.1M4.4 16l7.6 4.1 7.6-4.1" />
    </>
  ),
  sliders: (
    <>
      <path d="M5 7.4h14M5 12h14M5 16.6h14" />
      <circle cx="9" cy="7.4" r="2.1" fill="var(--surface)" />
      <circle cx="15.4" cy="12" r="2.1" fill="var(--surface)" />
      <circle cx="8.2" cy="16.6" r="2.1" fill="var(--surface)" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" />
    </>
  ),
  moon: <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2Z" />,
  globe: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.6 12h16.8M12 3.4c2.4 2.4 3.7 5.3 3.7 8.6s-1.3 6.2-3.7 8.6c-2.4-2.4-3.7-5.3-3.7-8.6S9.6 5.8 12 3.4Z" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.4 5 6v5.6c0 3.9 2.6 7.2 7 9 4.4-1.8 7-5.1 7-9V6Z" />
      <path d="m9.2 12 2 2 3.8-3.9" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v10.8M7.6 10.6l4.4 4.4 4.4-4.4" />
      <path d="M4.6 16.8v1.8a1.6 1.6 0 0 0 1.6 1.6h11.6a1.6 1.6 0 0 0 1.6-1.6v-1.8" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.4V4.6M7.6 9l4.4-4.4L16.4 9" />
      <path d="M4.6 16.8v1.8a1.6 1.6 0 0 0 1.6 1.6h11.6a1.6 1.6 0 0 0 1.6-1.6v-1.8" />
    </>
  ),
  image: (
    <>
      <rect x="3.8" y="4.6" width="16.4" height="14.8" rx="2.6" />
      <circle cx="9" cy="9.6" r="1.5" />
      <path d="m4.6 17.2 4.6-4.4a1.4 1.4 0 0 1 1.9 0l3.2 3 1.8-1.6a1.4 1.4 0 0 1 1.9.1l2 2" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.4" />
      <path d="m15.6 15.6 4.2 4.2" />
    </>
  ),
  printer: (
    <>
      <path d="M7 8V4.6h10V8" />
      <rect x="4.4" y="8" width="15.2" height="7.6" rx="1.8" />
      <path d="M7 13.6h10V19.4H7Z" />
      <path d="M16.6 10.6h.1" />
    </>
  ),
  copy: (
    <>
      <rect x="8.6" y="8.6" width="10.8" height="10.8" rx="2" />
      <path d="M15.4 8.6V6.4a1.8 1.8 0 0 0-1.8-1.8H6.4a1.8 1.8 0 0 0-1.8 1.8v7.2a1.8 1.8 0 0 0 1.8 1.8h2.2" />
    </>
  ),
  folder: (
    <path d="M3.8 7.2a1.8 1.8 0 0 1 1.8-1.8h3.6l2 2.4h7a1.8 1.8 0 0 1 1.8 1.8v8.6a1.8 1.8 0 0 1-1.8 1.8H5.6a1.8 1.8 0 0 1-1.8-1.8Z" />
  ),
  external: (
    <>
      <path d="M14 4.6h5.4V10" />
      <path d="M19.4 4.6 12 12" />
      <path d="M18.2 13.6v4.2a1.8 1.8 0 0 1-1.8 1.8H5.6a1.8 1.8 0 0 1-1.8-1.8V7.2a1.8 1.8 0 0 1 1.8-1.8h4.2" />
    </>
  ),
  wave: (
    <>
      <path d="M4 10.4v3.2M7.2 7.6v8.8M10.4 4.8v14.4M13.6 7.2v9.6M16.8 9.2v5.6M20 11.2v1.6" />
    </>
  ),
};

export function Icon({
  name,
  size = 24,
  strokeWidth = 1.8,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      {P[name]}
    </svg>
  );
}

/* ---------- 品牌标记：一格一格的微缩柜子 ---------- */
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect width="48" height="48" rx="13" fill="url(#lg-bg)" />
      <rect
        x="0.75"
        y="0.75"
        width="46.5"
        height="46.5"
        rx="12.25"
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="1.5"
      />
      <g transform="translate(24 25.5)">
        <path
          d="M0 -12.4 10.6 -6.6v10.6L0 9.6 -10.6 4V-6.6Z"
          fill="rgba(255,255,255,0.35)"
          stroke="rgba(255,255,255,0.85)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M-10.6 -6.6 0 -0.9l10.6-5.7M0 -0.9V9.6"
          stroke="rgba(255,255,255,0.85)"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <circle cx="0" cy="-3.6" r="2.2" fill="#FFF4E6" />
      </g>
      <defs>
        <linearGradient id="lg-bg" x1="6" y1="2" x2="42" y2="46" gradientUnits="userSpaceOnUse">
          <stop stopColor="#D98A54" />
          <stop offset="0.55" stopColor="#B9622F" />
          <stop offset="1" stopColor="#8C4620" />
        </linearGradient>
      </defs>
    </svg>
  );
}
