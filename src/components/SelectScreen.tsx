import { ErrorBanner } from "./Toasts";

const PROMISES: Array<{ tag: string; color: string; title: string; body: string }> = [
  {
    tag: "RO",
    color: "#e08a3c",
    title: "Read-only index",
    body: "FileQuest reads folder and file names and extracts text from supported documents (TXT, Markdown, code, DOCX, text PDFs) into a local index. It never writes to your files.",
  },
  {
    tag: "SAFE",
    color: "#6b9e5e",
    title: "Nothing is modified",
    body: "Files are never moved, renamed, edited or deleted. Opening a file hands it to your OS.",
  },
  {
    tag: "LOCAL",
    color: "#3f6c8e",
    title: "Stays on this computer",
    body: "Your index lives in a local database on this computer, with no account needed. AI is off until you enable a provider; if you enable a cloud provider, excerpts from the files you ask about are sent to it.",
  },
  {
    tag: "CLEAR",
    color: "#c65b6e",
    title: "Yours to clear",
    body: "You can wipe the index at any time from the pause menu or when switching folders.",
  },
];

export function SelectScreen({
  chosenPath,
  lastRoot,
  picking,
  error,
  onChoose,
  onUseLastRoot,
  onScan,
  onBack,
}: {
  chosenPath: string | null;
  lastRoot: string | null;
  picking: boolean;
  error: string | null;
  onChoose: () => void;
  onUseLastRoot: () => void;
  onScan: () => void;
  onBack: () => void;
}) {
  return (
    <div className="screen-bg relative flex h-full w-full items-center justify-center overflow-hidden px-4 py-8">
      <div className="fade-up pixel-frame pixel-scroll max-h-full w-full max-w-3xl overflow-y-auto">
        <div className="border-b-[3px] border-ink bg-amber px-5 py-4">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/70">
            Step 1 of 3 · Choose your territory
          </div>
          <h1 className="mt-1 font-pixel text-[16px] uppercase leading-relaxed text-deep">
            Pick a folder to chart
          </h1>
        </div>

        <div className="space-y-5 p-5">
          <p className="text-[23px] leading-tight text-ink/85">
            Choose the folder that holds your schoolwork — for example a{" "}
            <span className="font-bold">School</span> folder with Mathematics, Chemistry,
            English and friends inside. Each top-level folder becomes a region you can
            explore.
          </p>

          <div className="grid gap-3 sm:grid-cols-2">
            {PROMISES.map((p) => (
              <div key={p.tag} className="pixel-inset flex items-start gap-3 p-3">
                <span
                  className="kind-badge mt-0.5"
                  style={{ background: p.color, color: "#1b1420", borderColor: "#2b1d2a" }}
                >
                  {p.tag}
                </span>
                <div className="min-w-0">
                  <div className="font-pixel text-[9px] uppercase leading-relaxed text-ink">
                    {p.title}
                  </div>
                  <p className="mt-1 text-[19px] leading-tight text-ink/75">{p.body}</p>
                </div>
              </div>
            ))}
          </div>

          {error && <ErrorBanner message={error} />}

          <div className="pixel-inset-dark flex flex-col gap-2 p-3">
            <div className="font-pixel text-[8px] uppercase tracking-wider text-amber">
              Chosen folder
            </div>
            {chosenPath ? (
              <div className="break-all font-pixel text-[10px] leading-relaxed text-parchment">
                {chosenPath}
              </div>
            ) : (
              <div className="text-[21px] text-parchment/75">
                No folder chosen yet. Nothing will be scanned until you pick one.
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="px-btn px-btn-primary"
              onClick={onChoose}
              disabled={picking}
            >
              {picking ? "Opening picker..." : "Choose your school folder"}
            </button>
            {lastRoot && !chosenPath && (
              <button type="button" className="px-btn px-btn-sm" onClick={onUseLastRoot}>
                Use last folder
              </button>
            )}
          </div>

          {lastRoot && !chosenPath && (
            <div className="truncate text-[19px] text-ink/75">Last used: {lastRoot}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t-[3px] border-ink/40 bg-ink/5 px-5 py-4">
          <button type="button" className="px-btn px-btn-sm" onClick={onBack}>
            Back
          </button>
          <div className="flex items-center gap-3">
            <span className="hidden text-[19px] text-ink/75 sm:inline">
              Next: a read-only scan of names and text
            </span>
            <button
              type="button"
              className="px-btn px-btn-moss"
              onClick={onScan}
              disabled={!chosenPath}
            >
              Scan this folder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
