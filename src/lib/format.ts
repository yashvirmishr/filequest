import type { FsEntry } from "../contracts/types";

export type FileKind =
  | "document"
  | "image"
  | "audio"
  | "video"
  | "archive"
  | "code"
  | "other"
  | "folder";

export interface KindMeta {
  label: string;
  glyph: string;
  bg: string;
  fg: string;
}

export const KIND_META: Record<FileKind, KindMeta> = {
  document: { label: "Document", glyph: "DOC", bg: "#e08a3c", fg: "#1b1420" },
  image: { label: "Image", glyph: "IMG", bg: "#c65b6e", fg: "#f4e4c1" },
  audio: { label: "Audio", glyph: "AUD", bg: "#6b9e5e", fg: "#1b1420" },
  video: { label: "Video", glyph: "VID", bg: "#3f6c8e", fg: "#f4e4c1" },
  archive: { label: "Archive", glyph: "ZIP", bg: "#8a5a3c", fg: "#f4e4c1" },
  code: { label: "Code", glyph: "COD", bg: "#4e7c74", fg: "#f4e4c1" },
  other: { label: "File", glyph: "BIN", bg: "#6a5a72", fg: "#f4e4c1" },
  folder: { label: "Folder", glyph: "DIR", bg: "#d9b25f", fg: "#2b1d2a" },
};

const EXT_MAP: Record<string, FileKind> = {
  // documents
  pdf: "document",
  doc: "document",
  docx: "document",
  txt: "document",
  md: "document",
  rtf: "document",
  odt: "document",
  ppt: "document",
  pptx: "document",
  xls: "document",
  xlsx: "document",
  csv: "document",
  epub: "document",
  // images
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  bmp: "image",
  svg: "image",
  tif: "image",
  tiff: "image",
  ico: "image",
  // audio
  mp3: "audio",
  wav: "audio",
  ogg: "audio",
  flac: "audio",
  m4a: "audio",
  aac: "audio",
  wma: "audio",
  // video
  mp4: "video",
  mkv: "video",
  mov: "video",
  avi: "video",
  webm: "video",
  wmv: "video",
  m4v: "video",
  // archives
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  tar: "archive",
  gz: "archive",
  bz2: "archive",
  tgz: "archive",
  xz: "archive",
  // code
  ts: "code",
  tsx: "code",
  js: "code",
  jsx: "code",
  mjs: "code",
  cjs: "code",
  json: "code",
  html: "code",
  css: "code",
  scss: "code",
  py: "code",
  java: "code",
  c: "code",
  cc: "code",
  cpp: "code",
  h: "code",
  hpp: "code",
  rs: "code",
  go: "code",
  rb: "code",
  php: "code",
  swift: "code",
  kt: "code",
  dart: "code",
  lua: "code",
  sql: "code",
  toml: "code",
  bat: "code",
  ps1: "code",
  sh: "code",
  yml: "code",
  yaml: "code",
  xml: "code",
};

export function fileKindFromExtension(extension: string | null | undefined): FileKind {
  if (!extension) return "other";
  const ext = extension.replace(/^\./, "").toLowerCase();
  return EXT_MAP[ext] ?? "other";
}

export function fileKindFromName(name: string): FileKind {
  const base = baseName(name);
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "other";
  return fileKindFromExtension(base.slice(dot + 1));
}

export function kindForEntry(entry: FsEntry): FileKind {
  if (entry.entryType === "folder") return "folder";
  return fileKindFromExtension(entry.extension);
}

const API_KINDS: readonly FileKind[] = [
  "document",
  "image",
  "audio",
  "video",
  "archive",
  "code",
  "other",
  "folder",
];

/** Map the backend's `FileMetadata.kind` string into a UI FileKind when valid. */
export function kindFromApi(apiKind: string | null | undefined): FileKind | null {
  if (!apiKind) return null;
  const normalized = apiKind.toLowerCase() as FileKind;
  return (API_KINDS as readonly string[]).includes(normalized) ? normalized : null;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || Number.isNaN(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[idx]}`;
}

export function formatDate(epochMs: number | null | undefined): string {
  if (epochMs == null || Number.isNaN(epochMs)) return "—";
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return d.toDateString();
  }
}

export function formatDateTime(epochMs: number | null | undefined): string {
  if (epochMs == null) return "—";
  const d = new Date(epochMs);
  if (Number.isNaN(d.getTime())) return "—";
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${formatDate(epochMs)} · ${time}`;
}

export function displayExtension(entry: FsEntry): string {
  if (entry.entryType === "folder") return "Folder";
  if (!entry.extension) return "No extension";
  return `.${entry.extension}`;
}

export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 3) return text.slice(0, max);
  const keep = max - 3;
  const left = Math.ceil(keep / 2);
  const right = Math.floor(keep / 2);
  return `${text.slice(0, left)}...${text.slice(text.length - right)}`;
}

export function errorMessage(err: unknown): string {
  if (err == null) return "Something went wrong.";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || "Something went wrong.";
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function baseName(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}
