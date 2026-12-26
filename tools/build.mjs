import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
await build({
  entryPoints: ["src/main.js"],
  outfile: "game.js",
  bundle: true,
  minify: true,
  target: "es2020",
  charset: "utf8",
});
let total = 0;
for (const path of [
  "index.html",
  "game.js",
  "style.css",
  "xd-i18n.js",
  "xd-play.js",
  "locales/zh-CN.json",
  "locales/en.json",
  "dict-core.json",
]) {
  const n = gzipSync(readFileSync(path)).length;
  total += n;
  console.log(path, n);
}
console.log("gzip upper bound (both locales)", total);
if (total > 1048576) throw Error("startup budget");
