import React, { createContext, useContext, useEffect, useState } from "react";
import api from "../services/api.js";

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(localStorage.getItem("velora_token"));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const bootstrap = async () => {
      if (!token) {
        setLoading(false);
        return;
      }
      // A free-tier server can take 30-60s to wake up. Only an explicit "your
      // session is invalid" (401/403) signs the person out; a slow or
      // unreachable server is retried instead of silently deleting their login.
      const waits = [0, 2000, 5000, 10000, 15000];
      for (const wait of waits) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        try {
          const { data } = await api.get("/auth/me");
          setUser(data.user);
          break;
        } catch (err) {
          const status = err.response?.status;
          if (status === 401 || status === 403) {
            localStorage.removeItem("velora_token");
            setToken(null);
            break;
          }
        }
      }
      setLoading(false);
    };
    bootstrap();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The server ended this session (password changed / "log out of all devices"
  // elsewhere / token expired): sign out here as well.
  useEffect(() => {
    const onUnauthorized = () => {
      localStorage.removeItem("velora_token");
      setToken(null);
      setUser(null);
    };
    window.addEventListener("velora:unauthorized", onUnauthorized);
    return () => window.removeEventListener("velora:unauthorized", onUnauthorized);
  }, []);

  // After "change password" / "log out other devices" the server hands this
  // device a fresh token; the old one no longer works.
  const replaceToken = (newToken) => {
    if (!newToken) return;
    localStorage.setItem("velora_token", newToken);
    setToken(newToken);
  };

  const login = async (identifier, password) => {
    const { data } = await api.post("/auth/login", { identifier, password });
    localStorage.setItem("velora_token", data.token);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const register = async (payload) => {
    const { data } = await api.post("/auth/register", payload);
    localStorage.setItem("velora_token", data.token);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } catch {
      // ignore network errors on logout
    }
    localStorage.removeItem("velora_token");
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, loading, login, register, logout, setUser, replaceToken }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
