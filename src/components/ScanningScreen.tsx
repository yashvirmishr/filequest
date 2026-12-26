import { useEffect, useState } from "react";
import type { ScanStatus } from "../contracts/types";
import { api } from "../lib/api";
import { errorMessage } from "../lib/format";
import { ErrorBanner } from "./Toasts";

export function ScanningScreen({
  rootPath,
  error,
  onCancel,
  onRetry,
  onBack,
}: {
  rootPath: string;
  error: string | null;
  onCancel: () => void;
  onRetry: () => void;
  onBack: () => void;
}) {
  const [status, setStatus] = useState<ScanStatus | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  useEffect(() => {
    if (error) return;
    let alive = true;
    let timer: number | null = null;
    const stop = () => {
      if (timer != null) {
        clearInterval(timer);
        timer = null;
      }
    };
    const poll = async () => {
      if (!alive) return;
      try {
        const st = await api.get_scan_status();
        if (!alive) return;
        setStatus(st);
        setPollError(null);
        if (st.state !== "scanning") stop();
      } catch (err) {
        if (!alive) return;
        setPollError(errorMessage(err));
      }
    };
    void poll();
    timer = window.setInterval(() => {
      void poll();
    }, 150);
    return () => {
      alive = false;
      stop();
    };
  }, [error]);

  const statusIsError = status?.state === "error";
  const visibleError = error ?? (statusIsError ? status.message ?? "The scan failed." : pollError);
  const hasError = Boolean(visibleError);
  const isScanning = status?.state === "scanning";
  const errors = status?.errors ?? [];
  const currentPath = status?.currentPath ?? rootPath;
  const message = status?.message ?? status?.currentPath;

  return (
    <div className="screen-bg relative flex h-full w-full items-center justify-center overflow-hidden px-4 py-8">
      <div className="fade-up pixel-frame w-full max-w-2xl">
        <div className="border-b-[3px] border-ink bg-amber px-5 py-4">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/70">
            Step 2 of 3 · Read-only survey
          </div>
          <h1 className="mt-1 font-pixel text-[16px] uppercase leading-relaxed text-deep">
            Surveying the land
          </h1>
        </div>

        <div className="space-y-5 p-5">
          <div className="break-all text-[21px] leading-tight text-ink/80">
            Reading the shape of <span className="font-bold">{rootPath}</span>. Nothing is
            being changed on disk.
          </div>

          {hasError ? (
            <ErrorBanner message={visibleError ?? ""} onRetry={onRetry} />
          ) : (
            <>
              <div className="pixel-bar pixel-bar-indeterminate" role="progressbar" aria-label="Scanning folders">
                <div className="pixel-bar-fill" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="pixel-inset p-3">
                  <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                    Folders
                  </div>
                  <div className="font-pixel text-[18px] leading-relaxed text-ink">
                    {status?.folders ?? 0}
                  </div>
                </div>
                <div className="pixel-inset p-3">
                  <div className="font-pixel text-[8px] uppercase tracking-wider text-ink/75">
                    Files
                  </div>
                  <div className="font-pixel text-[18px] leading-relaxed text-ink">
                    {status?.files ?? 0}
                  </div>
                </div>
              </div>

              <div className="pixel-inset-dark marquee p-3">
                <div className="marquee-track text-[20px] text-parchment/85">
                  {currentPath} · scanning...
                </div>
              </div>

              {message && (
                <div className="text-[20px] text-ink/70">{message}</div>
              )}
            </>
          )}

          {errors.length > 0 && (
            <div className="pixel-inset max-h-32 overflow-y-auto p-3 pixel-scroll">
              <div className="font-pixel text-[8px] uppercase tracking-wider text-[#7d2a3d]">
                Skipped paths ({errors.length})
              </div>
              <ul className="mt-2 space-y-1">
                {errors.map((err, i) => (
                  <li key={`${err.path}-${i}`} className="break-all text-[18px] leading-tight text-ink/80">
                    <span className="font-bold">{err.path}</span> — {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {hasError ? (
              <button type="button" className="px-btn px-btn-sm" onClick={onBack}>
                Back
              </button>
            ) : (
              <span className="text-[19px] text-ink/75">
                A large folder can take a little while. You can cancel safely.
              </span>
            )}
            {isScanning && (
              <button type="button" className="px-btn px-btn-sm px-btn-danger" onClick={onCancel}>
                Cancel
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
