import { getThemeMeta } from "../lib/worldTheme";

export function ThemeBadge({ theme, className = "" }: { theme: string; className?: string }) {
  const meta = getThemeMeta(theme);
  return (
    <span
      className={`inline-flex items-center border-2 border-ink px-2 py-1 font-pixel text-[8px] uppercase leading-none shadow-[2px_2px_0_0_rgba(13,8,18,0.6)] ${className}`}
      style={{ background: meta.color, color: meta.fg }}
    >
      {meta.label}
    </span>
  );
}
