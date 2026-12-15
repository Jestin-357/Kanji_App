import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import sharp from "sharp";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/*
 * The app in index.html is a standalone single file with every textbook
 * illustration embedded as a base64 JPEG. That is great for offline use but
 * terrible for a phone: the deployed page used to be ~7.6 MB (4.8 MB gzipped).
 *
 * This plugin rewrites the page at build time only:
 *   - every inline JPEG becomes a small WebP file under dist/img/ (content
 *     hashed, loaded lazily, cached forever)
 *   - React/ReactDOM are inlined so the phone does not need two extra
 *     cross-origin requests
 *   - images get loading="lazy" / decoding="async"
 *
 * index.html itself stays untouched, so the single-file version still works.
 */
const WEBP_QUALITY = 62;
const MAX_WIDTH = 720;

function optimizeBuild() {
  let isBuild = false;
  const images = new Map();

  return {
    name: "manabi-optimize-build",
    apply: "build",

    configResolved(config) {
      isBuild = config.command === "build";
    },

    async transformIndexHtml(html) {
      if (!isBuild) return html;

      const uris = [...new Set(html.match(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g) || [])];
      for (const uri of uris) {
        const buf = Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
        const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12);
        if (!images.has(hash)) {
          images.set(
            hash,
            await sharp(buf)
              .rotate()
              .resize({ width: MAX_WIDTH, withoutEnlargement: true })
              .webp({ quality: WEBP_QUALITY, effort: 5 })
              .toBuffer()
          );
        }
        html = html.split(uri).join("img/" + hash + ".webp");
      }

      // Inline the UMD builds when they are available locally.
      const inline = [
        [
          "react",
          /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/react\/18\.3\.1\/umd\/react\.production\.min\.js"><\/script>/,
          "node_modules/react/umd/react.production.min.js",
        ],
        [
          "react-dom",
          /<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/react-dom\/18\.3\.1\/umd\/react-dom\.production\.min\.js"><\/script>/,
          "node_modules/react-dom/umd/react-dom.production.min.js",
        ],
      ];
      for (const [, tag, file] of inline) {
        if (tag.test(html) && fs.existsSync(file)) {
          const code = fs.readFileSync(file, "utf8");
          html = html.replace(tag, () => `<script>${code}</script>`);
        }
      }

      html = html
        .replaceAll('className: "pic"', 'className: "pic", loading: "lazy", decoding: "async"')
        .replaceAll('className: "pgimg"', 'className: "pgimg", loading: "lazy", decoding: "async"');

      return html;
    },

    closeBundle() {
      if (!isBuild || !images.size) return;
      const dir = path.resolve("dist/img");
      fs.mkdirSync(dir, { recursive: true });
      for (const [hash, buf] of images) {
        fs.writeFileSync(path.join(dir, hash + ".webp"), buf);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), optimizeBuild()],
});
