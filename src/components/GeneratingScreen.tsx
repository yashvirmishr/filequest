import { useEffect, useRef, useState } from "react";
import type { WorldState } from "../contracts/types";
import { Sparkles } from "./Sparkles";
import { ThemeBadge } from "./ThemeBadge";

export function GeneratingScreen({
  world,
  onEnter,
}: {
  world: WorldState;
  onEnter: () => void;
}) {
  const [revealed, setRevealed] = useState(0);
  const enteredRef = useRef(false);

  const enter = () => {
    if (enteredRef.current) return;
    enteredRef.current = true;
    onEnter();
  };

  useEffect(() => {
    enteredRef.current = false;
    let count = 0;
    const revealTimer = setInterval(() => {
      count += 1;
      setRevealed(Math.min(world.regions.length, count));
      if (count >= world.regions.length) clearInterval(revealTimer);
    }, 160);
    const autoTimer = setTimeout(enter, 160 * world.regions.length + 420);
    return () => {
      clearInterval(revealTimer);
      clearTimeout(autoTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.regions.length]);

  const totalRevealed = world.regions.length === 0 || revealed >= world.regions.length;

  return (
    <div className="screen-bg relative flex h-full w-full items-center justify-center overflow-hidden px-4 py-8">
      <Sparkles />
      <div className="fade-up pixel-frame relative z-10 w-full max-w-2xl">
        <div className="border-b-[3px] border-ink bg-amber px-5 py-4">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/70">
            Step 3 of 3 · Weaving the world
          </div>
          <h1 className="mt-1 font-pixel text-[16px] uppercase leading-relaxed text-deep">
            Charting {world.rootName}
          </h1>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-[22px] leading-tight text-ink/80">
            The survey is complete. Turning your folders into places, and your files into
            little discoveries...
          </p>

          {world.regions.length === 0 ? (
            <div className="pixel-inset p-4 text-[21px] text-ink/75">
              No top-level folders were found. Your campus will be a quiet plaza — you
              can still search and browse every file from the noticeboard.
            </div>
          ) : (
            <div className="space-y-2">
              {world.regions.map((region, i) => {
                const isShown = i < revealed;
                if (!isShown) return null;
                return (
                  <div
                    key={region.id}
                    className="fade-up pixel-inset flex items-center gap-3 px-3 py-2"
                  >
                    <span className="font-pixel text-[9px] text-ink/50">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-pixel text-[10px] leading-relaxed text-ink">
                        {region.name}
                      </div>
                      <div className="truncate text-[18px] leading-tight text-ink/65">
                        {region.description}
                      </div>
                    </div>
                    <ThemeBadge theme={region.theme} />
                  </div>
                );
              })}
            </div>
          )}

          <div className="pixel-inset-dark flex items-center justify-between gap-3 px-3 py-2.5">
            <span className="font-pixel text-[8px] uppercase tracking-wider text-parchment/70">
              Regions revealed
            </span>
            <span className="font-pixel text-[11px] text-amber">
              {Math.min(revealed, world.regions.length)} / {world.regions.length}
            </span>
          </div>

          <div className="flex items-center justify-end pt-1">
            <button
              type="button"
              className={`px-btn ${totalRevealed ? "px-btn-primary glow-pulse" : ""}`}
              onClick={enter}
            >
              Enter the world
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
