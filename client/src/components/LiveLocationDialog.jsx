import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import { X, MapPin, Loader2, LocateFixed, Radio, Send, RefreshCw, ShieldCheck } from "lucide-react";
import { useLiveLocation } from "../context/LiveLocationContext.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { mediaUrl } from "../utils/media.js";
import { InlineBoundary } from "./ErrorBoundary.jsx";

const LiveLocationMap = lazy(() => import("./LiveLocationMap.jsx"));

const DURATIONS = [
  { minutes: 15, label: "15 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 480, label: "8 hours" },
];

// "Share location" sheet (WhatsApp / Snapchat style):
//   - opens with a live map of where you are right now
//   - "Share live location" for 15 min / 1 h / 8 h, or
//   - "Send current location" as a one-time pin
// Tapping the button IS the consent; nothing is shared before that.
const LiveLocationDialog = ({ conversationId, groupChat, onClose }) => {
  const { user } = useAuth();
  const { getPosition, startLiveLocation, sendCurrentLocation } = useLiveLocation();
  const [minutes, setMinutes] = useState(60);
  const [pos, setPos] = useState(null); // { lat, lng, accuracy, raw }
  const [locating, setLocating] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null); // "live" | "pin"
  const alive = useRef(true);

  const locate = useCallback(async () => {
    setLocating(true);
    setError("");
    const got = await getPosition();
    if (!alive.current) return;
    setLocating(false);
    if (got.error) setError(got.error);
    else setPos(got);
  }, [getPosition]);

  useEffect(() => {
    alive.current = true;
    locate();
    return () => {
      alive.current = false;
    };
  }, [locate]);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const run = async (kind) => {
    if (busy) return;
    setBusy(kind);
    setError("");
    const res = kind === "live" ? await startLiveLocation(conversationId, minutes, pos) : await sendCurrentLocation(conversationId, pos);
    if (!alive.current) return;
    setBusy(null);
    if (res?.error) setError(res.error);
    else onClose();
  };

  const who = groupChat ? "everyone in this group" : "this chat";

  // Portal to <body>: the composer has a backdrop-filter, which would otherwise
  // make this "fixed" overlay size/centre itself to the composer instead of the window.
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Share location"
        initial={{ opacity: 0, y: 28 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 34 }}
        className="w-full sm:max-w-md max-h-modal-safe overflow-y-auto bg-sidebar border border-white/10 rounded-t-3xl sm:rounded-2xl pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:pb-4"
      >
        <div className="flex items-center justify-between px-4 pt-3 pb-2">
          <h2 className="font-display font-semibold flex items-center gap-2"><MapPin size={18} className="text-ember" /> Share location</h2>
          <button onClick={onClose} aria-label="Close" className="w-10 h-10 flex items-center justify-center text-muted hover:text-ink rounded-full hover:bg-white/5"><X size={18} /></button>
        </div>

        {/* Map preview */}
        <div className="relative mx-4 h-44 sm:h-48 rounded-2xl overflow-hidden bg-chat border border-white/5">
          {pos ? (
            <InlineBoundary label="Map" message="Couldn’t load the map preview.">
              <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center"><Loader2 size={20} className="animate-spin text-muted" /></div>}>
                <LiveLocationMap lat={pos.lat} lng={pos.lng} accuracy={pos.accuracy} live label="Your location" avatar={mediaUrl(user?.avatar)} name={user?.name} interactive={false} showRecenter={false} zoom={16} />
              </Suspense>
            </InlineBoundary>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-muted px-6 text-center">
              {locating ? (
                <><Loader2 size={22} className="animate-spin" /> Finding your location…</>
              ) : (
                <><LocateFixed size={22} /> We couldn’t find you yet.</>
              )}
            </div>
          )}
          {pos && (
            <button onClick={locate} disabled={locating} aria-label="Refresh location" className="absolute right-2 top-2 z-[500] w-9 h-9 rounded-full bg-white text-slate-800 shadow flex items-center justify-center disabled:opacity-60">
              <RefreshCw size={15} className={locating ? "animate-spin" : ""} />
            </button>
          )}
        </div>
        {pos?.accuracy != null && (
          <p className="mx-4 mt-1.5 text-[11px] text-muted">Accurate to about {Math.round(pos.accuracy)} m</p>
        )}

        {error && (
          <div role="alert" className="mx-4 mt-3 text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2 flex items-start gap-2">
            <span className="flex-1 min-w-0">{error}</span>
            <button onClick={locate} className="underline flex-shrink-0 min-h-[28px]">Retry</button>
          </div>
        )}

        {/* Live */}
        <div className="mx-4 mt-3 rounded-2xl border border-white/10 p-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center flex-shrink-0"><Radio size={18} /></span>
            <div className="min-w-0">
              <p className="text-sm font-medium">Share live location</p>
              <p className="text-xs text-muted">Updates as you move, for {who}.</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 mt-3" role="radiogroup" aria-label="Share for">
            {DURATIONS.map((d) => (
              <button
                key={d.minutes}
                role="radio"
                aria-checked={minutes === d.minutes}
                onClick={() => setMinutes(d.minutes)}
                className={`text-sm rounded-xl border min-h-[42px] transition-colors ${minutes === d.minutes ? "border-ember bg-ember/10 text-ember" : "border-white/10 text-ink hover:bg-white/5"}`}
              >
                {d.label}
              </button>
            ))}
          </div>
          <button
            onClick={() => run("live")}
            disabled={!!busy || locating || !pos}
            className="mt-3 w-full min-h-[46px] rounded-xl bg-ember text-bg font-medium flex items-center justify-center gap-2 hover:brightness-110 disabled:opacity-50"
          >
            {busy === "live" ? <Loader2 size={16} className="animate-spin" /> : <Radio size={16} />} Start sharing
          </button>
        </div>

        {/* One-time pin */}
        <button
          onClick={() => run("pin")}
          disabled={!!busy || locating || !pos}
          className="mx-4 mt-2 w-[calc(100%-2rem)] rounded-2xl border border-white/10 hover:bg-white/5 p-3 flex items-center gap-3 text-left disabled:opacity-50"
        >
          <span className="w-10 h-10 rounded-full bg-ember/15 text-ember flex items-center justify-center flex-shrink-0">
            {busy === "pin" ? <Loader2 size={18} className="animate-spin" /> : <Send size={17} />}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-medium">Send current location</span>
            <span className="block text-xs text-muted">A one-time pin of where you are right now.</span>
          </span>
        </button>

        <p className="mx-4 mt-3 text-[11px] text-muted flex items-start gap-1.5">
          <ShieldCheck size={13} className="flex-shrink-0 mt-px" />
          Only {who} can see it. Live sharing stops on its own when time runs out, and you can stop any time.
        </p>
      </motion.div>
    </div>,
    document.body
  );
};

export default LiveLocationDialog;
