// Where the backend lives, resolved ONE way for everything (REST, Socket.IO,
// uploaded media). Before, the socket and media URLs ignored VITE_API_URL and
// fell back to a hard-coded server: a deployment that set only VITE_API_URL
// (the usual case) had a working REST API but a real-time socket pointed at a
// DIFFERENT server - so login and chat history worked, while messages never
// went out, online status never updated and unread badges never cleared.
//
// Order of precedence:
//   socket : VITE_SOCKET_URL -> origin of VITE_API_URL -> VITE_SERVER_URL
//            -> dev proxy ("/") -> legacy default
//   media  : VITE_SERVER_URL -> origin of VITE_API_URL -> VITE_SOCKET_URL
//            -> dev proxy ("") -> legacy default

const LEGACY_DEFAULT = "https://nuvora-5171.onrender.com";

const originOf = (url) => {
  if (!url) return "";
  try {
    return new URL(url, window.location.origin).origin;
  } catch {
    return "";
  }
};

const env = import.meta.env;
const apiOrigin = /^https?:\/\//i.test(env.VITE_API_URL || "") ? originOf(env.VITE_API_URL) : "";

export const SOCKET_URL =
  env.VITE_SOCKET_URL || apiOrigin || env.VITE_SERVER_URL || (env.DEV ? "/" : LEGACY_DEFAULT);

export const SERVER_ORIGIN =
  env.VITE_SERVER_URL || apiOrigin || (env.DEV ? "" : env.VITE_SOCKET_URL || LEGACY_DEFAULT);

// True when a production build will talk to the hard-coded default because no
// backend URL was configured at build time - almost always a misconfiguration
// on a host like Vercel, and worth saying out loud.
export const USING_LEGACY_DEFAULT =
  !env.DEV && !env.VITE_SOCKET_URL && !apiOrigin && !env.VITE_SERVER_URL;
