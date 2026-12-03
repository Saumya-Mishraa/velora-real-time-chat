import React, { useEffect, useState } from "react";
import { X } from "lucide-react";

// Shared dialog shell (Settings, New chat, ...).
//
// Open/close is driven by plain state + CSS transitions, NOT by framer-motion's
// AnimatePresence. With AnimatePresence an exiting dialog is only removed once
// every animation inside it has finished - and a "shared layout" animation
// inside it (the theme picker's selection ring) could be interrupted and never
// finish. The dialog then stayed on screen invisibly (opacity 0), swallowing
// every tap on the page underneath: taps on the chat list were landing on the
// hidden theme cards and changing the theme. Here:
//   - the moment `open` turns false the layer stops accepting taps, and
//   - a timer removes it after the fade no matter what, so it can never get stuck.
const FADE_MS = 200;

const Modal = ({ open, onClose, title, children }) => {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      // Two frames so the "closed" styles are painted first and the fade-in runs.
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setShown(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        window.cancelAnimationFrame(raf2);
      };
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), FADE_MS + 40);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const active = open && shown;
  return (
    <div
      // No backdrop-blur here: blurring the WHOLE screen behind a dialog makes the
      // browser re-blur every pixel on every frame (theme changes, scrolling...),
      // which stalled rendering on laptops with integrated graphics.
      className={`fixed inset-0 bg-black/65 flex items-center justify-center z-50 px-4 py-6 transition-opacity duration-200 ${
        active ? "opacity-100" : "opacity-0"
      } ${open ? "" : "pointer-events-none"}`}
      onClick={open ? onClose : undefined}
      aria-hidden={!open}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`bg-sidebar border border-white/10 rounded-2xl w-full max-w-md max-h-modal-safe flex flex-col p-5 sm:p-6 shadow-2xl overflow-hidden transition-all duration-200 ease-out ${
          active ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-2"
        }`}
      >
        <div className="flex items-center justify-between mb-4 flex-shrink-0">
          <h3 className="font-display text-lg font-semibold">{title}</h3>
          <button onClick={onClose} className="text-muted hover:text-ink min-w-[32px] min-h-[32px] flex items-center justify-center" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="overflow-y-auto -mx-1 px-1">{children}</div>
      </div>
    </div>
  );
};

export default Modal;
