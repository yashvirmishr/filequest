import type { FilePreview } from "../contracts/types";
import { useEscapeLayer } from "./PanelFrame";

const CODE_EXTENSIONS = new Set([
  "py", "js", "jsx", "ts", "tsx", "mjs", "cjs", "json", "java", "c", "h",
  "cpp", "hpp", "cc", "cs", "rs", "go", "rb", "php", "swift", "kt", "sql",
  "sh", "bash", "zsh", "yml", "yaml", "toml", "xml", "css", "scss", "html",
  "htm", "ini", "cfg", "ps1", "bat",
]);

/** Code and config files render as a preserved block, not prose. */
function isCodeFile(name: string): boolean {
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return CODE_EXTENSIONS.has(ext);
}

/**
 * Clean, distraction-free study reader.
 *
 * The body is deliberately quiet: a warm paper sheet, readable typography and
 * generous line height. The 8-bit identity only shows up in small hints: the
 * pixel-font eyebrow, the thick ink frame and the hard pixel shadows.
 */
export function FileReader({
  title,
  pathLabel,
  preview,
  loading,
  onClose,
  onOpenExternal,
  onReveal,
}: {
  title: string;
  pathLabel?: string;
  preview: FilePreview | null;
  loading: boolean;
  onClose: () => void;
  onOpenExternal?: () => void;
  onReveal?: () => void;
}) {
  // Join the shared Escape stack so Esc closes only the reader layer, not the
  // preview panel underneath it (docs/research/D11).
  useEscapeLayer(onClose);

  const text = preview?.text ?? "";
  const isImage = preview?.kind === "image";

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#120c16]/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Reading ${title}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-[min(88vh,900px)] w-[min(820px,100%)] flex-col overflow-hidden border-4 border-[#241a26] bg-[#fdf8ec] shadow-[8px_8px_0_0_rgba(20,12,22,0.55)]">
        {/* Top chrome — quiet, one line */}
        <header className="flex items-center gap-3 border-b-2 border-[#241a26]/12 bg-[#fbf3e2] px-5 py-3">
          <div className="min-w-0 flex-1">
            <div className="font-pixel text-[7px] uppercase tracking-[0.18em] text-[#8a6a4a]">
              Reading
            </div>
            <div className="truncate text-[19px] font-semibold leading-tight text-[#2b1d2a]">
              {title}
            </div>
            {pathLabel && (
              <div className="truncate text-[13px] leading-tight text-[#6b5a62]">
                {pathLabel}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenExternal && (
              <button
                type="button"
                className="rounded-sm border-2 border-[#241a26] bg-[#fffaf0] px-2.5 py-1 font-pixel text-[8px] uppercase text-[#2b1d2a] shadow-[2px_2px_0_0_#241a26] hover:bg-[#ffe9c2]"
                onClick={onOpenExternal}
                title="Open with your system app"
              >
                Open in app
              </button>
            )}
            {onReveal && (
              <button
                type="button"
                className="rounded-sm border-2 border-[#241a26] bg-[#fffaf0] px-2.5 py-1 font-pixel text-[8px] uppercase text-[#2b1d2a] shadow-[2px_2px_0_0_#241a26] hover:bg-[#ffe9c2]"
                onClick={onReveal}
                title="Show in the file manager"
              >
                Reveal
              </button>
            )}
            <button
              type="button"
              className="rounded-sm border-2 border-[#241a26] bg-[#2b1d2a] px-3 py-1 font-pixel text-[8px] uppercase text-[#fdf8ec] shadow-[2px_2px_0_0_#241a26] hover:bg-[#3a2838]"
              onClick={onClose}
              aria-label="Close reader"
            >
              Close
            </button>
          </div>
        </header>

        {/* Paper body */}
        <div className="reader-scroll min-h-0 flex-1 overflow-auto px-8 py-8 sm:px-14 sm:py-10">
          {loading && (
            <div className="text-[17px] text-[#6b5a62]">Preparing the page…</div>
          )}

          {!loading && isImage && preview?.imageDataUrl && (
            <div className="flex h-full items-center justify-center">
              <img
                src={preview.imageDataUrl}
                alt={title}
                className="max-h-full max-w-full border-2 border-[#241a26] bg-[#fff] object-contain shadow-[4px_4px_0_0_rgba(36,26,38,0.35)]"
                style={{ imageRendering: "pixelated" }}
              />
            </div>
          )}

          {!loading && !isImage && text && <ReadableText text={text} code={isCodeFile(title)} />}

          {!loading && !isImage && !text && (
            <div className="mx-auto max-w-md text-center text-[17px] leading-relaxed text-[#6b5a62]">
              <div className="mx-auto mb-3 inline-block border-2 border-[#241a26] bg-[#ffe9c2] px-3 py-1 font-pixel text-[8px] uppercase text-[#2b1d2a] shadow-[2px_2px_0_0_#241a26]">
                No inline preview
              </div>
              <p>
                {preview?.message ??
                  "This file type can't be read inside FileQuest. Open it in your own app."}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Lightweight markdown-aware text: headings, bullets, quotes, plain paragraphs. */
function ReadableText({ text, code = false }: { text: string; code?: boolean }) {
  if (code) {
    return (
      <article className="mx-auto max-w-[76ch]">
        <pre className="overflow-x-auto whitespace-pre-wrap break-words border-2 border-[#241a26]/15 bg-[#f6ecd6] p-3 text-[15px] leading-[1.6] text-[#2b1d2a] [font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace]">
          {text}
        </pre>
      </article>
    );
  }
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let paragraph: string[] = [];
  let key = 0;

  const flush = () => {
    if (paragraph.length === 0) return;
    blocks.push(
      <p key={key++} className="my-3 text-[17px] leading-[1.7] text-[#2b1d2a]">
        {paragraph.join(" ")}
      </p>,
    );
    paragraph = [];
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      const cls =
        level <= 1
          ? "mt-6 mb-3 text-[26px] font-bold leading-tight text-[#241a26]"
          : level === 2
            ? "mt-6 mb-2 text-[21px] font-semibold leading-snug text-[#241a26]"
            : "mt-5 mb-1.5 text-[18px] font-semibold leading-snug text-[#3b2a3a]";
      const HeadingTag = level <= 1 ? "h1" : level === 2 ? "h2" : "h3";
      blocks.push(
        <HeadingTag key={key++} className={cls}>
          {heading[2]}
        </HeadingTag>,
      );
      continue;
    }
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      blocks.push(
        <div key={key++} className="my-1 flex gap-2 pl-1 text-[17px] leading-[1.65] text-[#2b1d2a]">
          <span className="mt-[9px] inline-block h-1.5 w-1.5 shrink-0 bg-[#c08a4c]" />
          <span>{bullet[1]}</span>
        </div>,
      );
      continue;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      flush();
      blocks.push(
        <blockquote
          key={key++}
          className="my-3 border-l-4 border-[#c08a4c] bg-[#f6ecd6] px-3 py-1.5 text-[16px] italic leading-relaxed text-[#4a3a44]"
        >
          {quote[1]}
        </blockquote>,
      );
      continue;
    }
    if (line.trim() === "") {
      flush();
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();

  return <article className="mx-auto max-w-[60ch]">{blocks}</article>;
}
