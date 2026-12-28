import { useEffect, useRef, useState, type ReactNode } from "react";
import { getVirtualRange } from "../lib/virtual";

/**
 * Fixed-row-height virtual list. Renders only the visible window plus a small
 * overscan, so folders with hundreds or thousands of files stay fast.
 */
export function VirtualList<T>({
  items,
  rowHeight,
  renderItem,
  getKey,
  resetKey,
  className = "",
  ariaLabel,
  overscan = 6,
}: {
  items: T[];
  rowHeight: number;
  renderItem: (item: T, index: number) => ReactNode;
  getKey: (item: T, index: number) => string | number;
  resetKey?: string | number;
  className?: string;
  ariaLabel?: string;
  overscan?: number;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 320);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
  }, [resetKey]);

  const { start, end } = getVirtualRange({
    total: items.length,
    scrollTop,
    viewportHeight,
    rowHeight,
    overscan,
  });

  return (
    <div
      ref={scrollRef}
      role="list"
      aria-label={ariaLabel}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      className={`pixel-scroll overflow-y-auto pr-1 ${className}`}
    >
      <div style={{ height: items.length * rowHeight, position: "relative" }}>
        {items.slice(start, end).map((item, offset) => {
          const index = start + offset;
          return (
            <div
              key={getKey(item, index)}
              role="listitem"
              style={{
                position: "absolute",
                top: index * rowHeight,
                left: 0,
                right: 0,
                height: rowHeight,
              }}
            >
              {renderItem(item, index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
