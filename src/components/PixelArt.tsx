export function PixelArt({
  rows,
  palette,
  pixel = 4,
  className = "",
}: {
  rows: string[];
  palette: Record<string, string>;
  pixel?: number;
  className?: string;
}) {
  const cols = rows[0]?.length ?? 0;
  return (
    <div
      className={`pixel-art ${className}`}
      style={{ gridTemplateColumns: `repeat(${cols}, ${pixel}px)` }}
      aria-hidden="true"
    >
      {rows.flatMap((row, y) =>
        row.split("").map((ch, x) => {
          const color = palette[ch];
          return (
            <span
              key={`${x}-${y}`}
              className="pixel-art-cell"
              style={{
                width: pixel,
                height: pixel,
                background: color ?? "transparent",
              }}
            />
          );
        }),
      )}
    </div>
  );
}

const BOOK_PALETTE: Record<string, string> = {
  k: "#1b1420",
  A: "#e08a3c",
  a: "#f4e4c1",
  p: "#c65b6e",
  m: "#6b9e5e",
};

// 14x14 pixel tome with a rose bookmark and moss spine detail.
const BOOK_ROWS = [
  "..............",
  "....kkkkkk....",
  "...kAAAAAAk...",
  "..kAaaaaaaAk..",
  "..kAappppaAk..",
  "..kAappppaAk..",
  "..kAappppaAk..",
  "..kAappppaAk..",
  "..kAaaaaaaAk..",
  "..kAaaaaaaAk..",
  "..kAaaaaammAk.",
  "...kAAAAAAk...",
  "....kkkkkk....",
  "..............",
];

export function PixelBook({ pixel = 5, className = "" }: { pixel?: number; className?: string }) {
  return <PixelArt rows={BOOK_ROWS} palette={BOOK_PALETTE} pixel={pixel} className={className} />;
}
