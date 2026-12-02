import React from "react";
import { useTheme } from "../context/ThemeContext.jsx";

/**
 * A soft color wipe expanding from the swatch the user tapped - a small,
 * deliberate flourish rather than an instant color snap.
 *
 * Built to be cheap for the browser's compositor: a single circle that only
 * MOVES (transform) and FADES (opacity). It deliberately avoids what made the
 * previous version freeze rendering on laptops with integrated graphics:
 *   - mix-blend-mode (forces the GPU to read back whatever is underneath,
 *     including the blurred modal backdrop, every frame)
 *   - an animated clip-path over the full screen
 *   - a full-screen element at all (this one is only as big as it needs to be)
 * It is removed by the ThemeProvider's timer, so it can never get stuck, and it
 * never intercepts clicks.
 */
const ThemeTransitionOverlay = () => {
  const { transition } = useTheme();
  if (!transition) return null;

  const w = typeof window !== "undefined" ? window.innerWidth : 1200;
  const h = typeof window !== "undefined" ? window.innerHeight : 800;
  // Radius that reaches the farthest corner from the tap point.
  const radius = Math.ceil(Math.hypot(Math.max(transition.x, w - transition.x), Math.max(transition.y, h - transition.y)));

  return (
    <div className="fixed inset-0 z-[999] pointer-events-none overflow-hidden" aria-hidden="true">
      <div
        key={`${transition.x}-${transition.y}-${transition.color}`}
        className="theme-wipe"
        style={{
          left: transition.x - radius,
          top: transition.y - radius,
          width: radius * 2,
          height: radius * 2,
          background: transition.color,
        }}
      />
    </div>
  );
};

export default ThemeTransitionOverlay;
