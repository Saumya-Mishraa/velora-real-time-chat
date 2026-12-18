import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { useAuth } from "./AuthContext.jsx";
import { SOCKET_URL, USING_LEGACY_DEFAULT } from "../config/backend.js";

const SocketContext = createContext(null);

const AUTH_ERRORS = ["Authentication failed", "No token provided", "User not found"];

export const SocketProvider = ({ children }) => {
  const { token, user } = useAuth();
  const socketRef = useRef(null);
  // The socket lives in state (not just a ref) so every consumer
  // re-renders with the live instance once it exists — reading
  // socketRef.current during render handed consumers `null` until some
  // unrelated re-render, which is how listeners were being attached late.
  const [socket, setSocket] = useState(null);
  const [connectionState, setConnectionState] = useState("offline");
  // Why we're not connected, in terms a person (or you, debugging a
  // deployment) can act on. null while connected.
  const [connectionIssue, setConnectionIssue] = useState(null); // { kind, message }

  useEffect(() => {
    if (!token || !user) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setSocket(null);
      setConnectionState("offline");
      setConnectionIssue(null);
      return undefined;
    }

    setConnectionState("connecting");

    if (USING_LEGACY_DEFAULT) {
      console.warn(
        `[Velora] No backend URL was set when this app was built, so real-time is connecting to the built-in default (${SOCKET_URL}). ` +
          "If your backend is somewhere else, set VITE_API_URL (e.g. https://your-backend.onrender.com/api) in your hosting provider's environment variables and redeploy."
      );
    }

    const socket = io(SOCKET_URL, {
      auth: { token },
      path: "/socket.io",
      // WebSocket first (fast), but fall back to HTTP long-polling if the
      // WebSocket can't be established (some proxies/networks/hosts block it).
      // Without tryAllTransports the client would retry WebSocket forever and
      // never connect.
      transports: ["websocket", "polling"],
      tryAllTransports: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000, // Render free instances can take a while to wake up
    });

    socket.on("connect", () => {
      window.__veloraSocketId = socket.id; // see services/api.js
      setConnectionState("connected");
      setConnectionIssue(null);
    });
    socket.on("disconnect", (reason) => {
      window.__veloraSocketId = undefined;
      setConnectionState("connecting");
      // The server closed us on purpose: socket.io won't retry by itself.
      if (reason === "io server disconnect") socket.connect();
    });
    socket.on("connect_error", (error) => {
      console.error("Socket connection error:", error);
      setConnectionState("connecting");
      const msg = String(error?.message || "");
      if (AUTH_ERRORS.includes(msg)) {
        setConnectionIssue({
          kind: "auth",
          message: "Your session isn’t valid on the server. Please sign in again.",
        });
      } else {
        setConnectionIssue({
          kind: "network",
          message: navigator.onLine === false ? "You’re offline." : "Can’t reach the server. Retrying…",
          detail: msg,
        });
      }
    });

    // Browsers throttle timers in background tabs and phones freeze them:
    // when the tab comes back or the network returns, reconnect right away
    // instead of waiting out the backoff.
    const wake = () => {
      if (!socket.connected) socket.connect(); // no-op if an attempt is already running
    };
    const onVisible = () => document.visibilityState === "visible" && wake();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);

    socketRef.current = socket;
    setSocket(socket);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
        setSocket(null);
      }
    };
    // Keyed on the user's id, not the user object: profile edits replace
    // the object and must not tear down and rebuild the socket.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, user?.id]);

  const reconnectNow = useCallback(() => {
    const s = socketRef.current;
    if (s && !s.connected) s.connect();
  }, []);

  return (
    <SocketContext.Provider value={{ socket, connectionState, connectionIssue, reconnectNow }}>
      {children}
    </SocketContext.Provider>
  );
};

export const useSocket = () => useContext(SocketContext);
