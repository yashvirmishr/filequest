import "@fontsource/press-start-2p/400.css";
import "@fontsource/vt323/400.css";
import "./styles.css";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { isTauri } from "./lib/api";

interface ErrorBoundaryState {
  error: Error | null;
}

/** Pixel-styled safety net so an unexpected render error never leaves a blank window. */
class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("FileQuest crashed:", error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="screen-bg scanlines vignette flex h-full w-full items-center justify-center overflow-hidden p-6">
        <div className="fade-up pixel-frame w-full max-w-xl p-6 text-center">
          <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/80">
            An unexpected rift
          </div>
          <h1 className="mt-2 font-pixel text-[18px] uppercase leading-relaxed text-ink">
            The world frayed
          </h1>
          <p className="mt-3 text-[22px] leading-tight text-ink/80">
            FileQuest hit an unexpected error while drawing this screen. Your files are
            safe and untouched.
          </p>
          <pre className="pixel-scroll pixel-inset mt-4 max-h-36 overflow-auto whitespace-pre-wrap break-words p-3 text-left text-[17px] leading-tight text-ink/70">
            {this.state.error.message || String(this.state.error)}
          </pre>
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              className="px-btn px-btn-primary"
              onClick={() => window.location.reload()}
            >
              Reload FileQuest
            </button>
          </div>
        </div>
      </div>
    );
  }
}

const container = document.getElementById("root");
if (!container) {
  throw new Error("Root element #root was not found in index.html");
}

/** Shown when the UI is opened in a plain browser tab: FileQuest is a desktop app. */
function DesktopOnly() {
  return (
    <div className="screen-bg scanlines vignette flex h-full w-full items-center justify-center overflow-hidden p-6">
      <div className="fade-up pixel-frame w-full max-w-xl p-6 text-center">
        <div className="font-pixel text-[8px] uppercase tracking-wider text-deep/80">
          FileQuest
        </div>
        <h1 className="mt-2 font-pixel text-[18px] uppercase leading-relaxed text-ink">
          Desktop app required
        </h1>
        <p className="mt-3 text-[22px] leading-tight text-ink/80">
          FileQuest reads your real school folders, so it runs as a desktop app with its
          Rust backend — not in a browser tab.
        </p>
        <p className="mt-3 text-[20px] leading-tight text-ink/70">
          Start it with <span className="keycap">npm run tauri dev</span> from the project
          folder, or install the built Windows app.
        </p>
      </div>
    </div>
  );
}

createRoot(container).render(
  <ErrorBoundary>{isTauri ? <App /> : <DesktopOnly />}</ErrorBoundary>,
);
