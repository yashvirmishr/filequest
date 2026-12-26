import type { ReactNode } from "react";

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
            <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/70">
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

export function ModalShell({
  children,
  align = "center",
  onBackdrop,
  showBackdrop = true,
}: {
  children: ReactNode;
  align?: "center" | "right";
  onBackdrop?: () => void;
  showBackdrop?: boolean;
}) {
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
        className={`fade-up relative z-10 w-full ${
          showBackdrop ? "" : "pointer-events-auto"
        } ${align === "right" ? "max-w-[460px]" : "max-w-[780px]"}`}
      >
        {children}
      </div>
    </div>
  );
}
