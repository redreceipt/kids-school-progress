export default function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#1d4ed8" />
      <path d="M32 14 L54 24 L32 34 L10 24 Z" fill="#ffffff" />
      <path d="M20 29 v10 c0 4 5 8 12 8 s12 -4 12 -8 v-10 l-12 6 Z" fill="#bfdbfe" />
      <rect x="50" y="26" width="3" height="16" rx="1.5" fill="#ffffff" />
    </svg>
  );
}
