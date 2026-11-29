import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin, ResolvedConfig } from "vite";

/** Cache public application code only; never discover arbitrary public files. */
export const publicShell = [
  "/index.html",
  "/offline.html",
  "/manifest.webmanifest",
  "/barangay-logo.svg",
  "/icons/bims-192.png",
  "/icons/bims-512.png",
  "/maps/payahan.geojson",
];

export function pwaShell(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "bims-public-shell",
    apply: "build",
    enforce: "post",
    configResolved(value) {
      config = value;
      if (config.base !== "/")
        throw new Error("BIMS PWA requires origin-root hosting (base '/').");
    },
    async writeBundle(_options, bundle) {
      const directory = resolve(config.root, config.build.outDir);
      const assets = [
        ...publicShell,
        ...Object.keys(bundle)
          .filter((name) =>
            /^assets\/[\w./-]+\.(js|css|woff2?|png|svg)$/.test(name),
          )
          .map((name) => `/${name}`),
      ].sort();
      const template = await readFile(
        resolve(config.root, "src/pwa/service-worker.js"),
        "utf8",
      );
      const hash = createHash("sha256").update(template);
      for (const path of assets)
        hash
          .update(path)
          .update(await readFile(resolve(directory, path.slice(1))));
      const cache = `bims-shell-${hash.digest("hex").slice(0, 20)}`;
      await writeFile(
        resolve(directory, "sw.js"),
        template
          .replace("__BIMS_CACHE_NAME__", JSON.stringify(cache))
          .replace("__BIMS_PRECACHE__", JSON.stringify(assets)),
      );
    },
  };
}
