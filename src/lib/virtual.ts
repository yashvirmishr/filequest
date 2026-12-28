export interface VirtualRangeInput {
  total: number;
  scrollTop: number;
  viewportHeight: number;
  rowHeight: number;
  overscan?: number;
}

export interface VirtualRange {
  start: number;
  end: number;
}

/** Visible index window [start, end) for a fixed-row-height list. */
export function getVirtualRange({
  total,
  scrollTop,
  viewportHeight,
  rowHeight,
  overscan = 6,
}: VirtualRangeInput): VirtualRange {
  if (total <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const visible = Math.max(1, Math.ceil(Math.max(0, viewportHeight) / rowHeight));
  const rawStart = Math.max(0, first - overscan);
  const rawEnd = Math.min(total, first + visible + overscan);
  const start = Math.min(rawStart, total - 1);
  return {
    start,
    end: Math.max(start + 1, rawEnd),
  };
}
