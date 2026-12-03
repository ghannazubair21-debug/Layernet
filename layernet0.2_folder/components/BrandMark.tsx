/** LayerNet brand mark (same artwork as the main project's AppShell). */
export default function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <circle cx="16" cy="16" r="13" fill="none" stroke="var(--rose-gold)" strokeWidth="1.5" />
      <path d="M3 16h26" stroke="var(--rose-gold)" strokeWidth="1.5" />
      <path d="M16 3c5 4.5 5 21.5 0 26M16 3c-5 4.5-5 21.5 0 26" fill="none" stroke="var(--sidebar-active)" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="3" fill="var(--sidebar-active)" />
    </svg>
  );
}
