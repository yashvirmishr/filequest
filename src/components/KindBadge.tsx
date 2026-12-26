import type { FsEntry } from "../contracts/types";
import { KIND_META, kindForEntry, type FileKind } from "../lib/format";

export function KindBadge({ kind }: { kind: FileKind }) {
  const meta = KIND_META[kind];
  return (
    <span
      className="kind-badge"
      style={{ background: meta.bg, color: meta.fg }}
      title={meta.label}
      aria-label={meta.label}
    >
      {meta.glyph}
    </span>
  );
}

export function EntryKindBadge({ entry }: { entry: FsEntry }) {
  return <KindBadge kind={kindForEntry(entry)} />;
}
