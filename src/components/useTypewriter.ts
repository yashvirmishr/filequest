import { useEffect, useState } from "react";

/**
 * Small Undertale-style typewriter reveal for dialogue lines.
 * Falls back to the full text immediately under prefers-reduced-motion.
 */
export function useTypewriter(text: string, speedMs = 14): string {
  const [shown, setShown] = useState(text);

  useEffect(() => {
    if (!text) {
      setShown("");
      return;
    }
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || text.length <= 1) {
      setShown(text);
      return;
    }
    setShown(text.slice(0, 1));
    let index = 1;
    const timer = window.setInterval(() => {
      index += 1;
      setShown(text.slice(0, index));
      if (index >= text.length) window.clearInterval(timer);
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [text, speedMs]);

  return shown;
}
