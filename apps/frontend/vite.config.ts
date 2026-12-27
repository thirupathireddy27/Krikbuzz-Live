import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");

  return {
    plugins: [react()],
    preview: {
      host: "0.0.0.0",
      allowedHosts: [
        "localhost",
        "127.0.0.1",
        "krikbuzz-live-frontend-production.up.railway.app",
        ".up.railway.app"
      ]
    },
    server: {
      host: "0.0.0.0",
      allowedHosts: [
        "localhost",
        "127.0.0.1",
        "krikbuzz-live-frontend-production.up.railway.app",
        ".up.railway.app"
      ],
      proxy: {
        "/api": env.VITE_API_PROXY_TARGET ?? "http://localhost:3000"
      }
    }
  };
});
