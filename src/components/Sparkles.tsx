interface SparkSpec {
  left: string;
  top: string;
  delay: string;
  duration: string;
  color: string;
  scale: number;
}

const SPARKS: SparkSpec[] = [
  { left: "6%", top: "18%", delay: "0s", duration: "4.2s", color: "sparkle", scale: 1 },
  { left: "14%", top: "68%", delay: "1.1s", duration: "5.4s", color: "sparkle-moss", scale: 0.8 },
  { left: "22%", top: "32%", delay: "0.6s", duration: "4.8s", color: "sparkle-parchment", scale: 1.1 },
  { left: "31%", top: "78%", delay: "1.8s", duration: "5.8s", color: "sparkle", scale: 0.8 },
  { left: "39%", top: "12%", delay: "2.4s", duration: "4.4s", color: "sparkle-rose", scale: 0.9 },
  { left: "48%", top: "86%", delay: "0.4s", duration: "5.2s", color: "sparkle", scale: 1.1 },
  { left: "57%", top: "22%", delay: "1.5s", duration: "4.9s", color: "sparkle-moss", scale: 0.8 },
  { left: "64%", top: "70%", delay: "2.1s", duration: "5.6s", color: "sparkle", scale: 1 },
  { left: "72%", top: "14%", delay: "0.9s", duration: "4.3s", color: "sparkle-parchment", scale: 0.9 },
  { left: "79%", top: "58%", delay: "2.8s", duration: "5.1s", color: "sparkle", scale: 1.1 },
  { left: "87%", top: "28%", delay: "0.2s", duration: "4.7s", color: "sparkle-rose", scale: 0.8 },
  { left: "93%", top: "74%", delay: "1.3s", duration: "5.5s", color: "sparkle", scale: 1 },
  { left: "10%", top: "44%", delay: "2.6s", duration: "3.9s", color: "sparkle-parchment", scale: 0.7 },
  { left: "90%", top: "48%", delay: "0.7s", duration: "4.6s", color: "sparkle-moss", scale: 0.8 },
];

export function Sparkles() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {SPARKS.map((s, i) => (
        <span
          key={i}
          className={`sparkle ${s.color}`}
          style={{
            left: s.left,
            top: s.top,
            animationDelay: s.delay,
            animationDuration: s.duration,
            transform: `scale(${s.scale})`,
          }}
        />
      ))}
    </div>
  );
}

export function PixelGround() {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 overflow-hidden" aria-hidden="true">
      <div className="absolute inset-x-0 bottom-0 h-9 bg-[#241a2b]" />
      <div className="absolute inset-x-0 bottom-9 h-2 bg-[#6b9e5e]" />
      <div className="absolute inset-x-0 bottom-7 flex justify-around">
        {Array.from({ length: 26 }).map((_, i) => (
          <span
            key={i}
            className="inline-block h-2 w-2"
            style={{
              background: i % 4 === 0 ? "#e08a3c" : i % 3 === 0 ? "#8fbf6a" : "#3d2c45",
              marginBottom: i % 2 === 0 ? 0 : 4,
            }}
          />
        ))}
      </div>
    </div>
  );
}
