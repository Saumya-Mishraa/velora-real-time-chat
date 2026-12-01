import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Smile, Film, Sticker, X } from "lucide-react";
import GifPicker from "./GifPicker.jsx";
import { useTheme } from "../context/ThemeContext.jsx";
import { InlineBoundary } from "./ErrorBoundary.jsx";

// Loading the emoji picker (and its dataset) lazily keeps it out of the first
// bundle; preloadEmojiPicker() fetches it while the browser is idle so the
// first tap on the smiley doesn't wait for a download.
const loadEmoji = () => import("emoji-picker-react");
const EmojiPicker = lazy(loadEmoji);
export const preloadEmojiPicker = () => {
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500));
  idle(() => loadEmoji().catch(() => {}));
};

const TABS = [
  { id: "emoji", label: "Emoji", icon: Smile },
  { id: "gifs", label: "GIFs", icon: Film },
  { id: "stickers", label: "Stickers", icon: Sticker },
];

// WhatsApp-style tray that docks between the chat and the composer (in the
// normal layout flow - it pushes the messages up instead of floating over them,
// so it can't overflow a phone screen or fight the keyboard).
//
// Tabs stay mounted once visited, so switching back is instant and the emoji
// grid keeps its scroll position. Emoji don't close the tray: pick several.
const MediaTray = ({ open, tab, onTab, onEmoji, onPickGif, onClose }) => {
  const { isLight } = useTheme();
  const [visited, setVisited] = useState(() => new Set());

  // Tabs you've opened stay mounted WHILE the tray is open (switching back is
  // instant), but when the tray closes everything is unmounted. The emoji picker
  // alone is ~1,900 elements: keeping it mounted-but-hidden made every
  // theme change, hover and re-render far heavier, for a tray that is closed
  // almost all of the time.
  useEffect(() => {
    if (!open) {
      setVisited((v) => (v.size ? new Set() : v));
      return;
    }
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)));
  }, [open, tab]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Emoji, GIFs and stickers"
      className="tray-enter flex flex-col -mx-3 sm:-mx-4 mt-2.5 -mb-[calc(0.625rem+env(safe-area-inset-bottom,0px))] sm:-mb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] border-t border-white/5 bg-sidebar h-[min(320px,42dvh)] sm:h-[340px] overflow-hidden pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="flex items-center gap-1 px-2 pt-1.5 pb-1 flex-shrink-0" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={`flex items-center gap-1.5 px-3 min-h-[38px] rounded-full text-sm transition-colors ${
              tab === t.id ? "bg-ember/15 text-ember" : "text-muted hover:text-ink hover:bg-white/5"
            }`}
          >
            <t.icon size={15} /> {t.label}
          </button>
        ))}
        <button onClick={onClose} aria-label="Close" className="ml-auto w-9 h-9 flex items-center justify-center rounded-full text-muted hover:text-ink hover:bg-white/5">
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 min-h-0 relative">
        {visited.has("emoji") && (
          <div hidden={tab !== "emoji"} className="absolute inset-0">
            <InlineBoundary label="Emoji picker" message="Couldn’t load the emoji picker.">
              <Suspense fallback={<div className="h-full flex items-center justify-center text-muted text-sm">Loading emoji…</div>}>
                <EmojiPicker
                  onEmojiClick={(d) => onEmoji(d.emoji)}
                  theme={isLight ? "light" : "dark"}
                  emojiStyle="native"
                  lazyLoadEmojis
                  width="100%"
                  height="100%"
                  previewConfig={{ showPreview: false }}
                  searchPlaceholder="Search emoji"
                  style={{ "--epr-bg-color": "transparent", "--epr-picker-border-color": "transparent", border: "none", borderRadius: 0 }}
                />
              </Suspense>
            </InlineBoundary>
          </div>
        )}
        {visited.has("gifs") && (
          <div hidden={tab !== "gifs"} className="absolute inset-0">
            <GifPicker kind="gifs" onPick={onPickGif} />
          </div>
        )}
        {visited.has("stickers") && (
          <div hidden={tab !== "stickers"} className="absolute inset-0">
            <GifPicker kind="stickers" onPick={onPickGif} />
          </div>
        )}
      </div>
    </div>
  );
};

export default MediaTray;
