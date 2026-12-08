import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { pwaShell } from "./build/pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");

  const backendUrl =
    env.BIMS_BACKEND_URL || "http://127.0.0.1:8000";

  return {
    plugins: [react(), pwaShell()],

    preview: {
      proxy: {
        "/api": backendUrl,
      },
    },

    server: {
      proxy: {
        "/api": {
          target: backendUrl,

          // Preserve same-origin cookies and CSRF
          // while forwarding requests to Django.
          configure(proxy) {
            proxy.on("error", (_error, _request, response) => {
              if (
                "writeHead" in response &&
                !response.headersSent
              ) {
                response.writeHead(503, {
                  "Content-Type": "application/json",
                });

                response.end(
                  JSON.stringify({
                    code: "backend_unavailable",
                    detail: `Django is not running on ${backendUrl}.`,
                  }),
                );
              }
            });
          },
        },
      },
    },
  };
});