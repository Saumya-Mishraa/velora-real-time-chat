import axios from "axios";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "/api",
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("velora_token");

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
    config.__token = token; // remembered so a late 401 can be matched to the token that caused it
  }
  // Lets the server keep THIS device's live connection when it signs out the others.
  if (typeof window !== "undefined" && window.__veloraSocketId) {
    config.headers["x-socket-id"] = window.__veloraSocketId;
  }

  return config;
});

// These answer 401 for "wrong password" etc. - that's not an expired session.
const PUBLIC_AUTH_PATHS = ["/auth/login", "/auth/register", "/auth/forgot-password", "/auth/reset-password", "/auth/check-username"];

// If the server says our session is no longer valid (password changed or
// "log out of all devices" on another device, token expired), sign out here too
// instead of leaving a half-working app. Only when the request that failed used
// the CURRENT token: a slow request from before a token swap must not log out
// the device that just got a fresh one.
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const url = error.config?.url || "";
    if (
      error.response?.status === 401 &&
      error.config?.__token &&
      error.config.__token === localStorage.getItem("velora_token") &&
      !PUBLIC_AUTH_PATHS.some((p) => url.includes(p))
    ) {
      window.dispatchEvent(new CustomEvent("velora:unauthorized"));
    }
    return Promise.reject(error);
  }
);

export default api;
