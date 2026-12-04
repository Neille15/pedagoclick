import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

function offlineShell() {
  return {
    name: "pedagoclick-offline-shell",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const assets = ["/index.html", ...Object.keys(bundle).filter((name) => name.startsWith("assets/")).map((name) => `/${name}`)];
      const worker = readFileSync(new URL("./offline-worker.js", import.meta.url), "utf8");
      const version = createHash("sha256").update(worker + JSON.stringify(assets)).digest("hex").slice(0, 16);
      this.emitFile({
        type: "asset",
        fileName: "offline-worker.js",
        source: worker.replace('"__PEDAGOCLICK_ASSETS__"', JSON.stringify(assets))
          .replace("__PEDAGOCLICK_CACHE__", `pedagoclick-shell-${version}`),
      });
    },
  };
}
export default defineConfig({
  define: {
    "import.meta.env.VITE_USE_HASH_ROUTER": JSON.stringify(process.env.VERCEL === "1"),
  },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    offlineShell(),
  ],
});
