// The design's logo tile: a pitch outline in white on the accent green.
export function LogoMark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`flex size-9 items-center justify-center rounded-[9px] bg-primary ${className}`}
    >
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <line x1="12" y1="4" x2="12" y2="20" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    </span>
  );
}
