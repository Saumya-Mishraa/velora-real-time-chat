import React, { useEffect, useState } from "react";
import { WifiOff, Loader2, RefreshCw } from "lucide-react";
import { useSocket } from "../context/SocketContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";

// Real-time is the heart of a chat app, so a lost connection must never be
// silent: this strip appears (after a short delay, so a quick reconnect
// doesn't flash it) whenever the live connection is down, says why in plain
// words, and offers the fix that applies.
const ConnectionBanner = () => {
  const { connectionState, connectionIssue, reconnectNow } = useSocket() || {};
  const { logout } = useAuth();
  const down = connectionState === "connecting";
  const [visible, setVisible] = useState(false);

  // Delay only on the transition into "down" (so a quick reconnect never
  // flashes the banner); a rejected session is shown immediately.
  useEffect(() => {
    if (!down) {
      setVisible(false);
      return undefined;
    }
    const t = setTimeout(() => setVisible(true), 2500);
    return () => clearTimeout(t);
  }, [down]);

  const auth = connectionIssue?.kind === "auth";
  if (!down || (!visible && !auth)) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed left-1/2 -translate-x-1/2 top-[calc(env(safe-area-inset-top,0px)+0.5rem)] z-[70] w-[calc(100%-1rem)] max-w-xl flex items-center gap-2.5 px-4 py-2 text-sm rounded-2xl border shadow-lg backdrop-blur ${
        auth ? "bg-red-950/90 border-red-500/40 text-red-100" : "bg-sidebar/95 border-amber/40 text-ink"
      }`}
    >
      {auth ? <WifiOff size={15} className="flex-shrink-0" /> : <Loader2 size={15} className="animate-spin flex-shrink-0" />}
      <span className="flex-1 min-w-0">
        {connectionIssue?.message || "Reconnecting…"}
        {!auth && <span className="text-muted"> Messages you send will go out as soon as you’re back.</span>}
      </span>
      {auth ? (
        <button onClick={() => logout()} className="flex-shrink-0 underline font-medium min-h-[32px]">Sign in again</button>
      ) : (
        <button onClick={reconnectNow} className="flex-shrink-0 flex items-center gap-1 underline min-h-[32px]">
          <RefreshCw size={13} /> Retry now
        </button>
      )}
    </div>
  );
};

export default ConnectionBanner;
