import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSocket } from "./SocketContext.jsx";
import { useAuth } from "./AuthContext.jsx";

// Sender side of live location. Lives at app level (not inside the chat
// window) so a share keeps updating while the person navigates around Velora.
//
// - Nothing is requested from the browser until the person opens the share
//   sheet and explicitly taps "Start sharing" / "Send".
// - navigator.geolocation.watchPosition feeds a throttle: send every
//   ~8s, or sooner after ~10m of movement (never faster than every 2.5s).
// - The share stops by itself at expiry (client timer here, server sweep
//   there); the sender can also stop any time - from the chat banner, the
//   message card or the map view.
// - A page reload no longer silently ends a share: active shares are
//   remembered locally and re-armed on load when the browser still has
//   location permission.
const LiveLocationContext = createContext({
  supported: false,
  startLiveLocation: async () => ({ error: "Not available." }),
  sendCurrentLocation: async () => ({ error: "Not available." }),
  getPosition: async () => ({ error: "Not available." }),
  stopLiveLocation: () => {},
  isSharing: () => false,
  sharesIn: () => [],
});

const SEND_EVERY_MS = 8000;
const MIN_GAP_MS = 2500;
const MOVE_THRESHOLD_M = 10;

const distanceM = (a, b) => {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

export const geoErrorText = (err) => {
  if (!err) return "Couldn’t get your location.";
  if (err.code === 1) return "Location permission is blocked. Allow location access for this site in your browser settings, then try again.";
  if (err.code === 2) return "Your device couldn’t determine its location. Check that location services are on.";
  if (err.code === 3) return "Getting your location timed out. Please try again.";
  return "Couldn’t get your location.";
};

const storeKey = (userId) => `velora_live_shares:${userId}`;

export const LiveLocationProvider = ({ children }) => {
  const { socket } = useSocket();
  const { user } = useAuth();
  const userId = user?.id;
  const socketRef = useRef(socket);
  socketRef.current = socket;
  const sharesRef = useRef(new Map()); // messageId -> { watchId, timer, expiresAt, conversationId, lastSent, lastPoint }
  const [shares, setShares] = useState([]); // [{ messageId, conversationId, expiresAt }]

  const supported =
    typeof navigator !== "undefined" && "geolocation" in navigator && (typeof window === "undefined" || window.isSecureContext !== false);

  const publish = useCallback(() => {
    const list = Array.from(sharesRef.current.entries()).map(([messageId, s]) => ({
      messageId,
      conversationId: s.conversationId,
      expiresAt: s.expiresAt,
    }));
    setShares(list);
    try {
      if (userId) {
        if (list.length) localStorage.setItem(storeKey(userId), JSON.stringify(list));
        else localStorage.removeItem(storeKey(userId));
      }
    } catch {
      /* storage unavailable */
    }
  }, [userId]);

  const stopLocal = useCallback(
    (messageId) => {
      const share = sharesRef.current.get(messageId);
      if (!share) return;
      if (share.watchId != null) navigator.geolocation.clearWatch(share.watchId);
      clearTimeout(share.timer);
      sharesRef.current.delete(messageId);
      publish();
    },
    [publish]
  );

  const stopLiveLocation = useCallback(
    (messageId) => {
      socketRef.current?.emit("location:stop", { messageId });
      stopLocal(messageId);
    },
    [stopLocal]
  );

  const sendPosition = useCallback(
    (messageId, pos) => {
      const share = sharesRef.current.get(messageId);
      if (!share) return;
      const now = Date.now();
      const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      const since = now - share.lastSent;
      const moved = share.lastPoint ? distanceM(share.lastPoint, point) : Infinity;
      if (since < MIN_GAP_MS) return;
      if (since < SEND_EVERY_MS && moved < MOVE_THRESHOLD_M) return;
      share.lastSent = now;
      share.lastPoint = point;
      socketRef.current?.emit("location:update", { messageId, ...point, accuracy: pos.coords.accuracy }, (res) => {
        if (res?.ended) stopLocal(messageId);
      });
    },
    [stopLocal]
  );

  // Begin watching for an already-created share (new, or resumed after reload).
  const arm = useCallback(
    (messageId, conversationId, expiresAt, first) => {
      const share = { watchId: null, timer: null, expiresAt, conversationId, lastSent: 0, lastPoint: null };
      sharesRef.current.set(messageId, share);
      publish();
      if (first) sendPosition(messageId, first);
      share.watchId = navigator.geolocation.watchPosition(
        (pos) => sendPosition(messageId, pos),
        (err) => {
          // Permission revoked mid-share: stop cleanly instead of silently going stale.
          if (err.code === 1) stopLiveLocation(messageId);
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
      );
      share.timer = setTimeout(() => stopLiveLocation(messageId), Math.max(0, expiresAt - Date.now()));
    },
    [publish, sendPosition, stopLiveLocation]
  );

  // One reading, for the share sheet's map preview and "send current location".
  const getPosition = useCallback(async ({ highAccuracy = true } = {}) => {
    if (!supported) return { error: "Your browser doesn’t support sharing location here (it needs a secure connection and location access)." };
    try {
      const pos = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: highAccuracy, timeout: 15000, maximumAge: 10000 })
      );
      return { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy, raw: pos };
    } catch (err) {
      return { error: geoErrorText(err), denied: err?.code === 1 };
    }
  }, [supported]);

  const startLiveLocation = useCallback(
    async (conversationId, minutes, knownPosition) => {
      if (!supported) return { error: "Your browser doesn’t support sharing live location here (it needs a secure connection and location access)." };
      const sock = socketRef.current;
      if (!sock?.connected) return { error: "You’re offline. Reconnect and try again." };

      // 1) Ask the browser first: a denied permission shouldn't leave an empty share behind.
      let first = knownPosition?.raw;
      if (!first) {
        const got = await getPosition();
        if (got.error) return { error: got.error };
        first = got.raw;
      }

      // 2) Tell the server (explicit consent flag is re-checked there).
      const res = await new Promise((resolve) =>
        sock.emit("location:start", { conversationId, durationMinutes: minutes, consent: true }, resolve)
      );
      if (!res || res.error || !res.message) return { error: res?.error || "Couldn’t start sharing." };

      const messageId = res.message._id;
      const expiresAt = new Date(res.expiresAt || res.message.location?.expiresAt).getTime();
      arm(messageId, conversationId, expiresAt, first);
      return { ok: true, messageId };
    },
    [supported, getPosition, arm]
  );

  // One-time pin ("Send current location").
  const sendCurrentLocation = useCallback(
    async (conversationId, knownPosition) => {
      const sock = socketRef.current;
      if (!sock?.connected) return { error: "You’re offline. Reconnect and try again." };
      let p = knownPosition;
      if (!p || typeof p.lat !== "number") {
        p = await getPosition();
        if (p.error) return { error: p.error };
      }
      const res = await new Promise((resolve) =>
        sock.emit("location:send", { conversationId, lat: p.lat, lng: p.lng, accuracy: p.accuracy }, resolve)
      );
      if (!res || res.error) return { error: res?.error || "Couldn’t send your location." };
      return { ok: true };
    },
    [getPosition]
  );

  // The server can also end a share (expiry sweep / started a newer one).
  useEffect(() => {
    if (!socket) return undefined;
    const onEnded = ({ messageId }) => stopLocal(messageId);
    socket.on("location:ended", onEnded);
    return () => socket.off("location:ended", onEnded);
  }, [socket, stopLocal]);

  // Resume shares that were live before a reload / tab restore - only if the
  // browser already granted location (never prompts on its own).
  useEffect(() => {
    if (!socket || !userId || !supported) return undefined;
    let cancelled = false;
    (async () => {
      let saved = [];
      try {
        saved = JSON.parse(localStorage.getItem(storeKey(userId)) || "[]");
      } catch {
        saved = [];
      }
      saved = saved.filter((s) => s?.messageId && s.expiresAt > Date.now() && !sharesRef.current.has(s.messageId));
      if (!saved.length) return;
      try {
        const perm = await navigator.permissions?.query({ name: "geolocation" });
        if (perm && perm.state !== "granted") {
          localStorage.removeItem(storeKey(userId));
          return;
        }
      } catch {
        /* permissions API unavailable: try anyway */
      }
      if (cancelled) return;
      saved.forEach((s) => arm(s.messageId, s.conversationId, s.expiresAt, null));
    })();
    return () => {
      cancelled = true;
    };
  }, [socket, userId, supported, arm]);

  // Leaving the app (logout / tab unmount) ends the watches (the stored list
  // is kept on purpose so a reload can resume them).
  useEffect(
    () => () => {
      sharesRef.current.forEach((s) => {
        if (s.watchId != null) navigator.geolocation?.clearWatch(s.watchId);
        clearTimeout(s.timer);
      });
      sharesRef.current.clear();
    },
    []
  );

  const value = useMemo(
    () => ({
      supported,
      startLiveLocation,
      sendCurrentLocation,
      getPosition,
      stopLiveLocation,
      isSharing: (id) => shares.some((s) => s.messageId === String(id)),
      sharesIn: (conversationId) => shares.filter((s) => String(s.conversationId) === String(conversationId)),
    }),
    [supported, startLiveLocation, sendCurrentLocation, getPosition, stopLiveLocation, shares]
  );
  return <LiveLocationContext.Provider value={value}>{children}</LiveLocationContext.Provider>;
};

export const useLiveLocation = () => useContext(LiveLocationContext);
