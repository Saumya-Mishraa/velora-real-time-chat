import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";

/**
 * Theme registry. Each entry's `id` must match a `[data-theme="id"]`
 * block defined in src/index.css — that's the only other place a new
 * theme needs to be registered.
 *
 * `swatch` = [background, primary accent, secondary accent] used to
 * render the preview dots and the transition-wipe color in the
 * theme selector — see components/ThemeSelector.jsx.
 */
export const THEMES = [
  {
    id: "nebula-ember",
    mode: "dark",
    name: "Nebula Ember",
    tagline: "Ember orange & lavender in near-black space.",
    swatch: ["#090A0F", "#FF6B4A", "#B58CFF"],
  },
  {
    id: "sakura-dream",
    mode: "dark",
    name: "Sakura Dream",
    tagline: "Soft rose and orchid, elegantly after-dark.",
    swatch: ["#140B14", "#FF6FA5", "#C99CFF"],
  },
  {
    id: "ocean-pulse",
    mode: "dark",
    name: "Ocean Pulse",
    tagline: "Deep currents with an electric cyan pulse.",
    swatch: ["#060B14", "#3AA0FF", "#5FD0FF"],
  },
  {
    id: "midnight-aurora",
    mode: "dark",
    name: "Midnight Aurora",
    tagline: "Green, blue and violet light in the dark.",
    swatch: ["#05070A", "#5FE2B8", "#A87CFF"],
  },
  {
    id: "daylight",
    mode: "light",
    name: "Daylight",
    tagline: "Clean, bright light mode for daytime.",
    swatch: ["#F3F5F9", "#E04624", "#6D4CD6"],
  },
];

const STORAGE_KEY = "velora_theme";
const LAST_DARK_KEY = "velora_last_dark_theme";
const DEFAULT_THEME = "nebula-ember";

const isValidTheme = (id) => THEMES.some((t) => t.id === id);

// The chosen theme is kept in localStorage AND a cookie: some browsers/privacy
// modes block or clear one of them, and the choice used to silently revert on
// the next refresh when localStorage wasn't usable.
const readStored = () => {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (isValidTheme(v)) return v;
  } catch {
    /* blocked */
  }
  try {
    const m = document.cookie.match(new RegExp(`(?:^|; )${STORAGE_KEY}=([^;]+)`));
    if (m && isValidTheme(m[1])) return m[1];
  } catch {
    /* blocked */
  }
  return null;
};
const writeStored = (id) => {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* quota / blocked - the cookie below still remembers it */
  }
  try {
    document.cookie = `${STORAGE_KEY}=${id}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    /* ignore */
  }
};

// Self-healing: some browser/GPU combinations can stop producing frames after
// a large restyle, which looks like a dead screen ("nothing responds") until
// the page is refreshed. After every theme change we confirm the browser is
// still painting; if it isn't within a few seconds (and the tab is visible) we
// reload. The new theme is already saved by then, so the person comes back to
// a working screen in the theme they picked - instead of a frozen one that
// reverts on refresh. Guarded so it can never reload in a loop.
const STALL_RELOAD_KEY = "velora_stall_reload_at";
const STALL_AFTER_MS = 3000;
const watchForStall = () => {
  let painted = false;
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => { painted = true; }));
  window.setTimeout(() => {
    if (painted || document.visibilityState !== "visible") return;
    try {
      const last = Number(window.sessionStorage.getItem(STALL_RELOAD_KEY) || 0);
      if (Date.now() - last < 20000) return;
      window.sessionStorage.setItem(STALL_RELOAD_KEY, String(Date.now()));
    } catch {
      /* sessionStorage unavailable: still reload once below */
    }
    console.warn("[Velora] Rendering stalled after a theme change - reloading to recover.");
    window.location.reload();
  }, STALL_AFTER_MS);
};

// Swap the theme WITHOUT animating every element's colours. index.css gives
// every element a colour transition (nice for hovers); on a theme change that
// meant thousands of elements animating at once, which froze weaker machines
// for seconds. The wipe overlay already provides the visual transition.
const applyThemeAttribute = (id) => {
  const root = document.documentElement;
  if (root.getAttribute("data-theme") === id) return;
  root.classList.add("theme-switching");
  root.setAttribute("data-theme", id);
  // Force the style recalculation while transitions are off, then restore them.
  void window.getComputedStyle(root).backgroundColor;
  const done = () => root.classList.remove("theme-switching");
  window.requestAnimationFrame(() => window.requestAnimationFrame(done));
  window.setTimeout(done, 120); // rAF is paused in background tabs
};
const ThemeContext = createContext(null);

export const ThemeProvider = ({ children }) => {
  const [themeId, setThemeId] = useState(() => {
    if (typeof window === "undefined") return DEFAULT_THEME;
    return readStored() || DEFAULT_THEME;
  });

  // When set, a full-screen radial "wipe" animates from this origin
  // to mark the theme change. Cleared automatically once it finishes.
  const [transition, setTransition] = useState(null);

  // The chosen appearance only applies inside the signed-in app (/app/*).
  // The landing page, login, signup and password pages keep Velora's
  // default look regardless of what theme the person picked in settings.
  const { pathname } = useLocation();
  const inApp = pathname === "/app" || pathname.startsWith("/app/");
  const appliedTheme = inApp ? themeId : DEFAULT_THEME;

  // Layout effect: the new theme is in place before the browser paints.
  useLayoutEffect(() => {
    applyThemeAttribute(appliedTheme);
  }, [appliedTheme]);

  useEffect(() => {
    writeStored(themeId);
  }, [themeId]);

  const transitionTimer = useRef(null);
  useEffect(() => () => window.clearTimeout(transitionTimer.current), []);

  const setTheme = useCallback(
    (id, origin) => {
      if (!isValidTheme(id) || id === themeId) return;
      const nextTheme = THEMES.find((t) => t.id === id);
      // Saved immediately - not only from an effect after the next paint - so
      // the choice survives even if the page is refreshed (or struggles)
      // right after the click.
      writeStored(id);
      if (origin && !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
        setTransition({ x: origin.x, y: origin.y, color: nextTheme.swatch[1] });
        window.clearTimeout(transitionTimer.current);
        transitionTimer.current = window.setTimeout(() => setTransition(null), 750);
      }
      setThemeId(id);
      watchForStall();
    },
    [themeId]
  );

  // Remember the last dark theme so the light/dark toggle can return to it.
  useEffect(() => {
    const t = THEMES.find((x) => x.id === themeId);
    if (t && t.mode !== "light") {
      try {
        window.localStorage.setItem(LAST_DARK_KEY, themeId);
      } catch {
        // ignore
      }
    }
  }, [themeId]);

  const isLight = THEMES.find((t) => t.id === themeId)?.mode === "light";

  const toggleMode = useCallback(
    (origin) => {
      let target = "daylight";
      if (isLight) {
        target = DEFAULT_THEME;
        try {
          const saved = window.localStorage.getItem(LAST_DARK_KEY);
          if (isValidTheme(saved) && THEMES.find((t) => t.id === saved).mode !== "light") target = saved;
        } catch {
          // ignore
        }
      }
      setTheme(target, origin);
    },
    [isLight, setTheme]
  );

  const value = useMemo(
    () => ({ themeId, theme: THEMES.find((t) => t.id === themeId), themes: THEMES, setTheme, transition, isLight, toggleMode }),
    [themeId, setTheme, transition, isLight, toggleMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
};
