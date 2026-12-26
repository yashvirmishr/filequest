import type { WorldState } from "../contracts/types";
import { PixelBook } from "./PixelArt";
import { PixelGround, Sparkles } from "./Sparkles";
import { ErrorBanner } from "./Toasts";

export function WelcomeScreen({
  persistedWorld,
  lastRoot,
  bootError,
  onContinue,
  onCreate,
}: {
  persistedWorld: WorldState | null;
  lastRoot: string | null;
  bootError: string | null;
  onContinue: () => void;
  onCreate: () => void;
}) {
  return (
    <div className="screen-bg relative flex h-full w-full items-center justify-center overflow-hidden px-6 py-10">
      <Sparkles />
      <PixelGround />

      <div className="fade-up relative z-10 flex w-full max-w-3xl flex-col items-center text-center">
        <div className="title-float mb-6 border-[3px] border-ink bg-deep/60 p-4 shadow-[0_0_0_3px_#e08a3c,8px_8px_0_0_rgba(13,8,18,0.7)]">
          <PixelBook pixel={6} />
        </div>

        <h1 className="pixel-logo text-[clamp(38px,8vw,76px)]">FileQuest</h1>

        <p className="mt-8 font-pixel text-[clamp(11px,1.6vw,15px)] uppercase tracking-[0.2em] text-amber">
          Your files. Your world.
        </p>

        <div className="mt-7 max-w-2xl space-y-3 text-[23px] leading-tight text-parchment/90">
          <p>
            Turn your school folders into a cosy little kingdom. Every folder becomes a
            place to explore, every document a treasure to discover.
          </p>
          <p className="text-parchment/70">
            FileQuest only <span className="text-amber">reads</span> your folder names and
            file paths to build the map. It never changes, moves, or deletes anything.
          </p>
        </div>

        {bootError && (
          <div className="mt-6 w-full max-w-xl text-left">
            <ErrorBanner message={bootError} />
          </div>
        )}

        <div className="mt-9 flex flex-col items-center gap-4 sm:flex-row">
          <button
            type="button"
            className="px-btn px-btn-primary px-8 py-4 text-[13px]"
            onClick={onCreate}
          >
            Create Your World
          </button>
          {persistedWorld && (
            <button
              type="button"
              className="px-btn px-6 py-4"
              onClick={onContinue}
              title={`Resume ${persistedWorld.rootName}`}
            >
              Continue
            </button>
          )}
        </div>

        {persistedWorld && (
          <p className="mt-4 text-[20px] text-parchment/70">
            World saved for{" "}
            <span className="text-amber">{persistedWorld.rootName}</span>
            {" · "}
            {persistedWorld.regions.length} region
            {persistedWorld.regions.length === 1 ? "" : "s"}
          </p>
        )}

        {!persistedWorld && lastRoot && (
          <p className="mt-4 max-w-lg truncate text-[20px] text-parchment/55">
            Last folder: {lastRoot}
          </p>
        )}

        <div className="mt-10 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 font-pixel text-[8px] uppercase tracking-wider text-parchment/45">
          <span>Read-only</span>
          <span className="text-amber/60">◆</span>
          <span>Local-only</span>
          <span className="text-amber/60">◆</span>
          <span>Your files stay yours</span>
        </div>
      </div>
    </div>
  );
}
