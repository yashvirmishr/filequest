import { useEffect, useRef, type ReactNode } from "react";

export function PanelFrame({
  title,
  eyebrow,
  onClose,
  children,
  footer,
  className = "",
}: {
  title: string;
  eyebrow?: string;
  onClose?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`pixel-frame relative flex max-h-[86vh] w-full flex-col ${className}`}>
      <div className="flex items-center justify-between gap-3 border-b-[3px] border-ink bg-amber px-4 py-3">
        <div className="min-w-0">
          {eyebrow && (
            <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/80">
              {eyebrow}
            </div>
          )}
          <h2 className="truncate font-pixel text-[12px] uppercase leading-relaxed text-deep">
            {title}
          </h2>
        </div>
        {onClose && (
          <button
            type="button"
            className="px-btn px-btn-xs shrink-0"
            onClick={onClose}
            aria-label="Close panel"
          >
            Close
          </button>
        )}
      </div>
      <div className="pixel-scroll min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      {footer && (
        <div className="border-t-[3px] border-ink/50 bg-ink/5 px-4 py-2">{footer}</div>
      )}
    </div>
  );
}

/** Module-level LIFO stack so Escape closes only the topmost modal layer. */
const escapeStack: symbol[] = [];

/** Exported so nested dialogs (e.g. FileReader) join the same Escape stack. */
export function useEscapeLayer(onEscape?: () => void) {
  const idRef = useRef<symbol | null>(null);
  if (idRef.current == null) idRef.current = Symbol("modal-layer");
  const handlerRef = useRef(onEscape);
  handlerRef.current = onEscape;

  useEffect(() => {
    const id = idRef.current;
    if (!id) return;
    escapeStack.push(id);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (escapeStack[escapeStack.length - 1] !== id) return;
      if (!handlerRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      handlerRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      const idx = escapeStack.lastIndexOf(id);
      if (idx >= 0) escapeStack.splice(idx, 1);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);
}

export function ModalShell({
  children,
  align = "center",
  onBackdrop,
  onEscape,
  showBackdrop = true,
  label,
  widthClass = "max-w-[780px]",
}: {
  children: ReactNode;
  align?: "center" | "right";
  onBackdrop?: () => void;
  onEscape?: () => void;
  showBackdrop?: boolean;
  label?: string;
  /** Tailwind max-width class for the dialog card (ignored when align="right"). */
  widthClass?: string;
}) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useEscapeLayer(onEscape ?? onBackdrop);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.contains(document.activeElement)) {
      dialog.focus({ preventScroll: true });
    }
    // Focus trap: Tab/Shift+Tab stays inside the dialog (WCAG 2.4.3).
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !dialog) return;
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      }
    };
    dialog?.addEventListener("keydown", onKeyDown);
    return () => {
      dialog?.removeEventListener("keydown", onKeyDown);
      if (previous && typeof previous.focus === "function" && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div
      className={`fixed inset-0 z-40 flex justify-center p-4 ${
        align === "right" ? "items-center md:justify-end md:pr-8" : "items-center"
      } ${showBackdrop ? "" : "pointer-events-none"}`}
    >
      {showBackdrop && (
        <div
          className="absolute inset-0 bg-[#0d0812]/70"
          onClick={onBackdrop}
          aria-hidden="true"
        />
      )}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className={`fade-up relative z-10 w-full outline-none ${
          showBackdrop ? "" : "pointer-events-auto"
        } ${align === "right" ? "max-w-[460px]" : widthClass}`}
      >
        {children}
      </div>
    </div>
  );
}
