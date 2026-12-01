import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MapPin, Loader2, Navigation, ArrowLeft, Square, ExternalLink, Radio } from "lucide-react";
import { useLiveLocation } from "../context/LiveLocationContext.jsx";
import { mediaUrl } from "../utils/media.js";
import { InlineBoundary } from "./ErrorBoundary.jsx";

// Leaflet is only fetched when a location message is actually shown.
const LiveLocationMap = lazy(() => import("./LiveLocationMap.jsx"));

const hhmm = (d) => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const timeLeft = (ms) => {
  const mins = Math.ceil(ms / 60000);
  if (mins <= 1) return "less than a minute left";
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h} h ${m} min left` : `${h} h left`;
};

const ago = (ms, now) => {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 10) return "Updated just now";
  if (s < 60) return `Updated ${s}s ago`;
  if (s < 3600) return `Updated ${Math.floor(s / 60)} min ago`;
  return `Updated at ${hhmm(ms)}`;
};

const directionsUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
const openUrl = (lat, lng) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`;

// Mounts its children only once scrolled into view, and keeps them mounted -
// a long chat history doesn't spin up a map for every old location message.
const WhenVisible = ({ children, className, style }) => {
  const ref = useRef(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return undefined;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: "150px" }
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [seen]);
  return <div ref={ref} className={className} style={style}>{seen ? children : null}</div>;
};

const MapFallback = () => (
  <div className="absolute inset-0 flex items-center justify-center bg-black/10"><Loader2 size={18} className="animate-spin opacity-70" /></div>
);

// Full-screen map: follow the person, recenter, directions, stop (sender).
const LocationViewer = ({ message, loc, live, isOwn, now, expiresMs, hasCoords, onClose, onStop }) => {
  const name = isOwn ? "You" : message.sender?.name || "Location";
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return createPortal(
    <div className="immersive fixed inset-0 z-[98] bg-bg text-white flex flex-col" role="dialog" aria-modal="true" aria-label={`${name} location`}>
      <div className="relative z-[600] flex items-center gap-3 px-3 pt-[calc(env(safe-area-inset-top,0px)+0.5rem)] pb-3 bg-sidebar border-b border-white/10">
        <button onClick={onClose} aria-label="Back" className="w-11 h-11 rounded-full hover:bg-white/10 flex items-center justify-center"><ArrowLeft size={20} /></button>
        <div className="min-w-0 flex-1">
          <p className="font-medium truncate">{isOwn ? "Your location" : `${name}’s location`}</p>
          <p className="text-xs text-white/65 flex items-center gap-1.5">
            {live ? <><span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Live · {timeLeft(expiresMs - now)}</> : loc.pinned ? `Shared at ${hhmm(loc.startedAt)}` : "Live location ended"}
          </p>
        </div>
      </div>

      <div className="relative flex-1 min-h-0">
        {hasCoords ? (
          <InlineBoundary label="Map" message="Couldn’t load the map.">
            <Suspense fallback={<MapFallback />}>
              <LiveLocationMap lat={loc.lat} lng={loc.lng} accuracy={loc.accuracy} live={live} label={`${name} location`} avatar={mediaUrl(message.sender?.avatar)} name={message.sender?.name} zoom={16} />
            </Suspense>
          </InlineBoundary>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70 text-sm px-8 text-center">
            <Loader2 size={22} className="animate-spin" />
            {isOwn ? "Getting your location…" : "Waiting for their location…"}
          </div>
        )}
      </div>

      <div className="relative z-[600] bg-sidebar border-t border-white/10 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] space-y-2">
        {live && loc.updatedAt && <p className="text-xs text-white/60 text-center">{ago(loc.updatedAt, now)}</p>}
        <div className="flex gap-2 max-w-md mx-auto">
          {hasCoords && (
            <a href={directionsUrl(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer" className="flex-1 min-h-[46px] rounded-xl bg-ember text-bg font-medium text-sm flex items-center justify-center gap-2 hover:brightness-110">
              <Navigation size={16} /> Directions
            </a>
          )}
          {hasCoords && (
            <a href={openUrl(loc.lat, loc.lng)} target="_blank" rel="noopener noreferrer" className="min-h-[46px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-sm flex items-center justify-center gap-2" aria-label="Open in OpenStreetMap">
              <ExternalLink size={16} />
            </a>
          )}
          {isOwn && live && (
            <button onClick={onStop} className="flex-1 min-h-[46px] rounded-xl bg-red-500/90 hover:bg-red-500 text-white font-medium text-sm flex items-center justify-center gap-2">
              <Square size={14} fill="currentColor" /> Stop sharing
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

const LiveLocationCard = ({ message, isOwn }) => {
  const { stopLiveLocation, isSharing } = useLiveLocation();
  const loc = message.location || {};
  const pinned = !!loc.pinned;
  const [now, setNow] = useState(Date.now());
  const [viewer, setViewer] = useState(false);

  const expiresMs = loc.expiresAt ? new Date(loc.expiresAt).getTime() : 0;
  const startedMs = loc.startedAt ? new Date(loc.startedAt).getTime() : 0;
  const live = !pinned && !!loc.live && !loc.ended && expiresMs > now;

  // Tick while live so "x min left" / "updated" stay honest and the card flips
  // to "ended" the moment the share expires.
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [live]);

  const hasCoords = (live || pinned) && typeof loc.lat === "number" && typeof loc.lng === "number";
  const sharingHere = isOwn && live && isSharing(message._id);
  const name = isOwn ? "You" : message.sender?.name || "Someone";
  const total = expiresMs && startedMs ? expiresMs - startedMs : 0;
  const pct = live && total ? Math.max(0, Math.min(100, ((expiresMs - now) / total) * 100)) : 0;

  // ---- ended live share -----------------------------------------------------
  if (!live && !pinned) {
    return (
      <div className="w-[min(17rem,100%)] min-w-[210px] flex items-center gap-3 py-0.5" onClick={(e) => e.stopPropagation()}>
        <span className="w-11 h-11 rounded-full bg-black/15 flex items-center justify-center flex-shrink-0"><MapPin size={19} className="opacity-60" /></span>
        <div className="min-w-0">
          <p className="text-sm font-medium">Live location ended</p>
          <p className="text-xs opacity-70">{startedMs ? `Shared ${hhmm(startedMs)}${expiresMs ? ` – ${hhmm(Math.min(expiresMs, now))}` : ""}` : "No longer available"}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-[min(18rem,100%)] min-w-[230px]" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1.5 text-sm font-medium mb-1.5">
        {live ? <Radio size={15} className="text-emerald-400 animate-pulse flex-shrink-0" /> : <MapPin size={15} className="text-ember flex-shrink-0" />}
        <span className="truncate">{pinned ? (isOwn ? "You shared a location" : `${name} shared a location`) : isOwn ? "You’re sharing live location" : `${name} is sharing live location`}</span>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => setViewer(true)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), setViewer(true))}
        aria-label="Open map"
        className="relative block w-full h-36 rounded-xl overflow-hidden bg-black/20 text-left group cursor-pointer"
      >
        <WhenVisible className="absolute inset-0">
          {hasCoords ? (
            <InlineBoundary label="Map" message="Couldn’t load the map.">
            <Suspense fallback={<MapFallback />}>
              <LiveLocationMap lat={loc.lat} lng={loc.lng} accuracy={live ? loc.accuracy : 0} live={live} label={`${name} location`} avatar={mediaUrl(message.sender?.avatar)} name={message.sender?.name} interactive={false} showRecenter={false} zoom={15} />
            </Suspense>
            </InlineBoundary>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-xs opacity-80 px-4 text-center">
              <Loader2 size={16} className="animate-spin" />
              {isOwn ? "Getting your location…" : "Waiting for their location…"}
            </div>
          )}
        </WhenVisible>
        {/* Transparent layer so a tap opens the full map instead of panning the preview. */}
        <span className="absolute inset-0 z-[500]" />
        {hasCoords && (
          <span className="absolute right-2 bottom-2 z-[501] text-[11px] bg-black/55 text-white rounded-full px-2.5 py-1 flex items-center gap-1 group-hover:bg-black/70">
            <Navigation size={11} /> Open
          </span>
        )}
      </div>

      {live && (
        <div className="mt-2">
          <div className="h-1 rounded-full bg-black/20 overflow-hidden" role="progressbar" aria-label="Time remaining" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <div className="h-full bg-emerald-400 transition-[width] duration-1000" style={{ width: `${pct}%` }} />
          </div>
          <div className="flex items-center justify-between text-[11px] opacity-80 mt-1">
            <span>{timeLeft(expiresMs - now)}</span>
            <span>{loc.updatedAt ? ago(loc.updatedAt, now) : ""}</span>
          </div>
        </div>
      )}

      {isOwn && live && (
        <button
          type="button"
          onClick={() => stopLiveLocation(message._id)}
          className="mt-2 w-full min-h-[40px] rounded-lg bg-black/20 hover:bg-black/30 text-sm font-medium transition-colors flex items-center justify-center gap-2"
        >
          <Square size={12} fill="currentColor" /> Stop sharing
        </button>
      )}
      {isOwn && live && !sharingHere && (
        <p className="text-[11px] opacity-70 mt-1">This device isn’t updating this share right now (it was started elsewhere). Start a new one to keep sharing.</p>
      )}

      {viewer && (
        <LocationViewer
          message={message}
          loc={loc}
          live={live}
          isOwn={isOwn}
          now={now}
          expiresMs={expiresMs}
          hasCoords={hasCoords}
          onClose={() => setViewer(false)}
          onStop={() => stopLiveLocation(message._id)}
        />
      )}
    </div>
  );
};

export default LiveLocationCard;
