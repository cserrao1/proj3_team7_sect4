import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The API server (npm run server) runs next to Vite; /api/... is forwarded to it.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ""); // "" = also read variables without a VITE_ prefix
  const apiProxy = {
    "/api": { target: `http://127.0.0.1:${env.API_PORT || 3001}`, changeOrigin: true },
  };
  const proxy = { ...apiProxy };

  return {
    plugins: [react()],
                            server: { proxy },
                            preview: {
                              proxy,
                            allowedHosts: [".trycloudflare.com"],
                            },
                            // Pre-bundle the Excel library at startup so Vite doesn't reload the page the first time
                            // you upload an Excel file.
                            optimizeDeps: {
                              include: ["xlsx"],
                            esbuildOptions: { target: "esnext" },
                            },
                            build: { target: "esnext" },
  };
});
