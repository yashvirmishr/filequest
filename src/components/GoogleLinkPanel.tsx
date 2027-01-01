import { useEffect, useState } from "react";
import type {
  GoogleCourse,
  GoogleDriveFile,
  GoogleMaterial,
  GoogleStatus,
} from "../contracts/google";
import { errorMessage } from "../lib/format";
import { googleApi } from "../lib/google";
import { PanelFrame } from "./PanelFrame";
import { type Notify } from "./Toasts";

const INBOX_KEY = "filequest.inbox.v1";

function inboxName(): string {
  try {
    return window.localStorage.getItem(INBOX_KEY)?.trim() || "Inbox";
  } catch {
    return "Inbox";
  }
}

/**
 * Google Drive + Classroom link — experimental spike.
 *
 * Connects a student's own Google account on the device (OAuth loopback +
 * PKCE), lists their Classroom courses and course materials, and copies a file
 * into the village's Inbox folder. Nothing is sent anywhere except the API
 * calls the student just asked for.
 */
export function GoogleLinkPanel({
  onClose,
  notify,
  onImported,
}: {
  onClose: () => void;
  notify: Notify;
  /** Called after a file lands in the Inbox so the world can refresh. */
  onImported?: () => void;
}) {
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [clientId, setClientId] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [courses, setCourses] = useState<GoogleCourse[] | null>(null);
  const [course, setCourse] = useState<GoogleCourse | null>(null);
  const [materials, setMaterials] = useState<GoogleMaterial[] | null>(null);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFile[] | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    googleApi
      .google_link_status()
      .then((next) => {
        setStatus(next);
        if (next.client_id) setClientId(next.client_id);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const connect = async () => {
    setConnecting(true);
    setError(null);
    try {
      const next = await googleApi.google_connect(clientId);
      setStatus(next);
      notify("success", "Google account connected.");
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      notify("error", message);
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    setBusy("disconnect");
    setError(null);
    try {
      setStatus(await googleApi.google_disconnect());
      setCourses(null);
      setMaterials(null);
      setDriveFiles(null);
      setCourse(null);
      notify("info", "Google account disconnected.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const loadCourses = async () => {
    setBusy("courses");
    setError(null);
    try {
      setCourses(await googleApi.google_classroom_courses());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const openCourse = async (next: GoogleCourse) => {
    setCourse(next);
    setMaterials(null);
    setBusy(`course:${next.id}`);
    setError(null);
    try {
      setMaterials(await googleApi.google_course_materials(next.id));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const loadDriveFiles = async () => {
    setBusy("drive");
    setError(null);
    try {
      setDriveFiles(await googleApi.google_drive_files(search));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (fileId: string, name: string) => {
    setBusy(`import:${fileId}`);
    setError(null);
    try {
      const path = await googleApi.google_import_file(fileId, name, inboxName());
      notify("success", `Saved ${name} to your ${inboxName()} folder.`);
      notify("info", path);
      onImported?.();
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      notify("error", message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <PanelFrame
      title="Google (experiment)"
      eyebrow="Drive + Classroom"
      onClose={onClose}
      className="max-w-[720px]"
    >
      {error && (
        <div className="mb-3 border-[3px] border-rose bg-rose/15 p-3 text-[19px] leading-tight text-[#7d2a3d]">
          {error}
        </div>
      )}

      {!status && <p className="text-[20px] text-ink/70">Checking the connection...</p>}

      {status && !status.connected && (
        <div className="space-y-3">
          <p className="text-[20px] leading-tight text-ink/85">
            Paste a Google OAuth <b>client id</b> (type “Desktop app”) from your own
            Google Cloud project. FileQuest opens your browser, you approve once, and
            the token stays in the Windows Credential Manager.
          </p>
          <label className="block">
            <span className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
              OAuth client id
            </span>
            <input
              className="pixel-inset mt-1 w-full px-3 py-2 text-[19px]"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="1234-abcd.apps.googleusercontent.com"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <button
            type="button"
            className="px-btn"
            onClick={() => void connect()}
            disabled={connecting || !clientId.trim()}
          >
            {connecting ? "Waiting for your browser..." : "Connect Google account"}
          </button>
          <p className="text-[18px] leading-tight text-ink/60">
            Setup steps: docs/GOOGLE_LINK_SPIKE.md. Nothing is sent to Google until you
            press Connect.
          </p>
        </div>
      )}

      {status?.connected && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-[20px] text-ink/85">
              Connected{status.email ? ` as ${status.email}` : ""}.
            </div>
            <button
              type="button"
              className="px-btn px-btn-sm"
              onClick={() => void disconnect()}
              disabled={busy === "disconnect"}
            >
              {busy === "disconnect" ? "Disconnecting..." : "Disconnect"}
            </button>
          </div>

          <div className="pixel-inset p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
                Classroom
              </span>
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void loadCourses()}
                disabled={busy === "courses"}
              >
                {busy === "courses" ? "Loading..." : courses ? "Reload courses" : "Show courses"}
              </button>
            </div>
            {courses && courses.length === 0 && (
              <p className="mt-2 text-[19px] text-ink/70">No active courses on this account.</p>
            )}
            {courses && courses.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {courses.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className={`w-full border-[3px] px-3 py-2 text-left text-[19px] ${
                        course?.id === c.id
                          ? "border-accent bg-amber/40"
                          : "border-ink/30 bg-white/40 hover:bg-amber/20"
                      }`}
                      onClick={() => void openCourse(c)}
                    >
                      <span className="font-bold">{c.name}</span>
                      {c.section ? ` · ${c.section}` : ""}
                      {c.room ? ` · room ${c.room}` : ""}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {course && busy !== `course:${course.id}` && materials && (
              <div className="mt-3 space-y-2">
                <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
                  {course.name} · {materials.length} item{materials.length === 1 ? "" : "s"}
                </div>
                {materials.length === 0 && (
                  <p className="text-[19px] text-ink/70">Nothing posted in this course yet.</p>
                )}
                {materials.map((m) => (
                  <div key={m.id} className="border-[3px] border-ink/25 bg-white/40 p-2">
                    <div className="text-[19px] leading-tight text-ink/90">
                      <span className="font-pixel text-[8px] uppercase text-ink/50">
                        {m.kind === "work" ? "work" : "material"}
                      </span>{" "}
                      {m.title}
                    </div>
                    {m.files.length === 0 && (
                      <div className="text-[18px] text-ink/55">No downloadable files.</div>
                    )}
                    {m.files.map((f) => (
                      <div key={f.id} className="mt-1 flex items-center justify-between gap-2">
                        <span className="truncate text-[18px] text-ink/75">{f.title}</span>
                        <button
                          type="button"
                          className="px-btn px-btn-xs"
                          onClick={() => void importFile(f.id, f.title)}
                          disabled={busy === `import:${f.id}`}
                        >
                          {busy === `import:${f.id}` ? "Saving..." : "Add to Inbox"}
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {course && busy === `course:${course.id}` && (
              <p className="mt-2 text-[19px] text-ink/70">Loading {course.name}...</p>
            )}
          </div>

          <div className="pixel-inset p-3">
            <div className="font-pixel text-[9px] uppercase tracking-wider text-ink/75">
              Recent Drive files
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                className="pixel-inset min-w-[200px] flex-1 px-3 py-2 text-[19px]"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search file names (optional)"
                spellCheck={false}
              />
              <button
                type="button"
                className="px-btn px-btn-sm"
                onClick={() => void loadDriveFiles()}
                disabled={busy === "drive"}
              >
                {busy === "drive" ? "Loading..." : "Find files"}
              </button>
            </div>
            {driveFiles && driveFiles.length === 0 && (
              <p className="mt-2 text-[19px] text-ink/70">No files matched.</p>
            )}
            {driveFiles && driveFiles.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {driveFiles.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2">
                    <span className="truncate text-[19px] text-ink/80">{f.name}</span>
                    <button
                      type="button"
                      className="px-btn px-btn-xs"
                      onClick={() => void importFile(f.id, f.name)}
                      disabled={busy === `import:${f.id}`}
                    >
                      {busy === `import:${f.id}` ? "Saving..." : "Add to Inbox"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </PanelFrame>
  );
}
