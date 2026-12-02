import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Stamped into the bundle so Settings -> Appearance can show which build is
// actually running (handy to confirm a redeploy really went live).
const BUILD_STAMP = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_BUILD__: JSON.stringify(BUILD_STAMP),
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:5000",
      "/uploads": "http://localhost:5000",
      "/socket.io": { target: "http://localhost:5000", ws: true },
    },
  },
});
