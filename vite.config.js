import { createReadStream, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

const ASSET_MIRROR = fileURLToPath(new URL("assets/", import.meta.url));

// Same responses as serve.py, for `npm run dev` and `npm run preview`: cross-origin isolation headers
// (SharedArrayBuffer, so threaded wasm) and the local, gitignored model mirror under /assets/.
function localServer() {
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      const name = /^\/assets\/([\w.-]+)(?:\?|$)/.exec(req.url)?.[1];
      const file = name && statSync(ASSET_MIRROR + name, { throwIfNoEntry: false });
      if (!file?.isFile()) return next();
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Length", file.size);
      createReadStream(ASSET_MIRROR + name).pipe(res);
    });
  };
  return { name: "barbet-local-server", configureServer: install, configurePreviewServer: install };
}

// The R2 bucket's CORS rules allow http://127.0.0.1:8766 but no other local origin, so a different
// port must be asked for (`-- --port 8767`) instead of being picked silently.
const local = { host: "127.0.0.1", port: 8766, strictPort: true };

export default defineConfig({
  plugins: [localServer(), sveltekit()],
  server: local,
  preview: local,
});
