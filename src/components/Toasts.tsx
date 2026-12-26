export type ToastKind = "error" | "info" | "success";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export type Notify = (kind: ToastKind, message: string) => void;

const TOAST_ACCENT: Record<ToastKind, string> = {
  error: "#c65b6e",
  info: "#e08a3c",
  success: "#6b9e5e",
};

const TOAST_TAG: Record<ToastKind, string> = {
  error: "ERR",
  info: "NOTE",
  success: "OK",
};

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed right-4 top-20 z-50 flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto fade-up flex items-start gap-2.5 border-[3px] bg-[#1b1420]/95 px-3 py-2.5 text-parchment shadow-[4px_4px_0_0_#0d0812]"
          style={{ borderColor: TOAST_ACCENT[t.kind] }}
        >
          <span
            className="kind-badge mt-0.5"
            style={{ background: TOAST_ACCENT[t.kind], color: "#1b1420", borderColor: "#0d0812" }}
          >
            {TOAST_TAG[t.kind]}
          </span>
          <p className="min-w-0 flex-1 break-words text-[20px] leading-tight">{t.message}</p>
          <button
            type="button"
            className="shrink-0 border-2 border-parchment/40 px-1.5 font-pixel text-[8px] text-parchment/80 hover:bg-parchment/10"
            onClick={() => onDismiss(t.id)}
            aria-label="Dismiss notification"
          >
            X
          </button>
        </div>
      ))}
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
  retryLabel = "Retry",
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="flex items-start gap-3 border-[3px] border-rose bg-rose/15 px-3 py-2.5 text-ink shadow-[3px_3px_0_0_rgba(43,29,42,0.25)]">
      <span
        className="kind-badge mt-0.5"
        style={{ background: "#c65b6e", color: "#f4e4c1", borderColor: "#2b1d2a" }}
      >
        ERR
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-pixel text-[9px] uppercase leading-relaxed text-[#7d2a3d]">
          Something went wrong
        </div>
        <div className="break-words text-[20px] leading-tight">{message}</div>
      </div>
      {onRetry && (
        <button type="button" className="px-btn px-btn-xs shrink-0" onClick={onRetry}>
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function LoadingRow({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 py-4 text-ink">
      <span className="inline-flex gap-1">
        <span className="blink-slow inline-block h-3 w-3 bg-amber" />
        <span className="blink-slow inline-block h-3 w-3 bg-amber [animation-delay:150ms]" />
        <span className="blink-slow inline-block h-3 w-3 bg-amber [animation-delay:300ms]" />
      </span>
      <span className="font-pixel text-[10px] uppercase text-ink/80">{label}</span>
    </div>
  );
}
