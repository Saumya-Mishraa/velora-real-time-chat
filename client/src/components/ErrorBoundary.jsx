import React from "react";

// Dead screens are the worst failure a chat app can have, so nothing is allowed
// to take the whole app down silently.
//
//  - ErrorBoundary (default export): wraps the entire app. Shows what went
//    wrong in plain words WITH the technical message (so a screenshot is enough
//    to diagnose it), a Reload button and "Reset appearance" - and if the cause
//    is a stale cached build after a redeploy (a lazy-loaded file that no
//    longer exists), it reloads once by itself to pick up the new version.
//  - InlineBoundary: wraps one optional widget (emoji picker, map...) so its
//    failure shows a small "couldn't load - Retry" instead of crashing the app.

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Loading chunk [\w-]+ failed|Unexpected token '<'|is not a valid JavaScript MIME type/i;
const RELOAD_FLAG = "velora_chunk_reload_at";

const resetAppearance = () => {
  try { localStorage.removeItem("velora_theme"); localStorage.removeItem("velora_last_dark_theme"); } catch { /* ignore */ }
  try { document.cookie = "velora_theme=; path=/; max-age=0"; } catch { /* ignore */ }
  window.location.reload();
};

export class InlineBoundary extends React.Component {
  state = { error: null, attempt: 0 };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    console.error(`[Velora] ${this.props.label || "Widget"} failed to load:`, error);
  }
  retry = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));
  render() {
    if (this.state.error) {
      return (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-sm text-muted p-4 text-center" role="alert">
          <p>{this.props.message || "Couldn’t load this."}</p>
          <button onClick={this.retry} className="underline text-ember min-h-[36px]">Retry</button>
        </div>
      );
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}

class ErrorBoundary extends React.Component {
  state = { error: null, info: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error("[Velora] The app crashed:", error, info?.componentStack);
    this.setState({ info });
    if (CHUNK_ERROR.test(String(error?.message || error))) {
      try {
        const last = Number(sessionStorage.getItem(RELOAD_FLAG) || 0);
        if (Date.now() - last > 60000) {
          sessionStorage.setItem(RELOAD_FLAG, String(Date.now()));
          window.location.reload();
        }
      } catch {
        /* sessionStorage unavailable: show the screen below instead */
      }
    }
  }

  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    const message = String(error?.message || error);
    const stale = CHUNK_ERROR.test(message);
    const btn = "min-h-[44px] px-5 rounded-full text-sm font-medium";
    return (
      <div
        role="alert"
        style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "rgb(var(--color-bg, 9 10 15))", color: "rgb(var(--color-ink, 235 236 245))", fontFamily: "Inter, system-ui, sans-serif" }}
      >
        <div style={{ maxWidth: 520, width: "100%" }}>
          <h1 style={{ fontSize: 22, fontWeight: 600, marginBottom: 8 }}>Something went wrong</h1>
          <p style={{ opacity: 0.75, fontSize: 14, marginBottom: 16 }}>
            {stale
              ? "Velora was updated while this page was open. Reloading will load the latest version."
              : "The screen hit an unexpected error. Your messages are safe - reloading usually fixes it."}
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 16 }}>
            <button className={btn} style={{ background: "rgb(var(--color-accent, 255 107 74))", color: "#fff" }} onClick={() => window.location.reload()}>Reload</button>
            <button className={btn} style={{ background: "rgba(127,127,127,.2)", color: "inherit" }} onClick={resetAppearance}>Reset appearance &amp; reload</button>
          </div>
          <details style={{ fontSize: 12, opacity: 0.8 }}>
            <summary style={{ cursor: "pointer" }}>Technical details</summary>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", marginTop: 8, maxHeight: 220, overflow: "auto" }}>
              {message}
              {info?.componentStack ? `\n${info.componentStack.split("\n").slice(0, 8).join("\n")}` : ""}
            </pre>
          </details>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
