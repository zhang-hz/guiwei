export function StatusBar() {
  return (
    <div className="status-bar" aria-hidden="true">
      <span className="status-bar__time">9:41</span>
      <span className="status-bar__icons">
        {/* 信号 */}
        <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor">
          <rect x="0" y="8" width="3" height="4" rx="1" />
          <rect x="4.6" y="5.6" width="3" height="6.4" rx="1" />
          <rect x="9.2" y="3.2" width="3" height="8.8" rx="1" />
          <rect x="13.8" y="0.8" width="3" height="11.2" rx="1" />
        </svg>
        {/* Wi-Fi */}
        <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor">
          <path d="M8 2.1c2.6 0 5 1 6.8 2.7l-1.3 1.3A8 8 0 0 0 8 3.9a8 8 0 0 0-5.5 2.2L1.2 4.8A9.4 9.4 0 0 1 8 2.1Z" />
          <path d="M8 5.6c1.7 0 3.3.7 4.5 1.8l-1.3 1.3A4.7 4.7 0 0 0 8 7.4c-1.2 0-2.4.5-3.2 1.3L3.5 7.4A6.3 6.3 0 0 1 8 5.6Z" />
          <path d="M8 9.1c.9 0 1.7.4 2.3 1L8 12.3 5.7 10c.6-.6 1.4-1 2.3-1Z" />
        </svg>
        {/* 电池 */}
        <svg width="25" height="12" viewBox="0 0 25 12" fill="none">
          <rect
            x="0.75"
            y="0.75"
            width="21"
            height="10.5"
            rx="3.2"
            stroke="currentColor"
            strokeOpacity="0.4"
          />
          <rect x="2.4" y="2.4" width="16" height="7.2" rx="2" fill="currentColor" />
          <path
            d="M23.2 4.1v3.8c.9-.3 1.4-.9 1.4-1.9s-.5-1.6-1.4-1.9Z"
            fill="currentColor"
            fillOpacity="0.45"
          />
        </svg>
      </span>
    </div>
  );
}
