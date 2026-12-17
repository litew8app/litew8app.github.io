// Collects the web app's own files. Used two ways:
//   node native/build-www.mjs app   -> native/www, the copy built into the Android app
//   node native/build-www.mjs list  -> app-files.json next to index.html, which tells installed apps what's new (run when the site is published)
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync, mkdirSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
const root = join(dirname(fileURLToPath(import.meta.url)), ".."), mode = process.argv[2];
// Raise this only when the web code needs something new from the Android shell. Older app builds then keep their
// current version and ask for the app update first. It's the GitHub run number of the first build that has it.
const MIN_SHELL = 1;
const KEEP = ["index.html", "social.js", "native.js", "emoji-data.js", "fonts", "icons", "exercises", "vendor"];
const walk = p => statSync(join(root, p)).isDirectory() ? readdirSync(join(root, p)).sort().flatMap(f => walk(p + "/" + f)) : [p];
const files = {};
for (const f of KEEP.flatMap(walk)) if (f !== "icons/icon-source.png" && !f.split("/").some(x => x.startsWith("."))) files[f] = createHash("sha256").update(readFileSync(join(root, f))).digest("hex");
const t = +(process.env.COMMIT_TIME || execSync("git log -1 --format=%ct", { cwd: root }).toString().trim());
const app = readFileSync(join(root, "index.html"), "utf8").match(/const APP_VERSION="([^"]+)"/)[1];
const v = app + "-" + createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 8);
const list = JSON.stringify({ v, t, minShell: MIN_SHELL, files });
if (mode === "list") writeFileSync(join(root, "app-files.json"), list);
else if (mode === "app") {
  const out = join(root, "native/www"); rmSync(out, { recursive: true, force: true });
  for (const f of Object.keys(files)) { mkdirSync(dirname(join(out, f)), { recursive: true }); copyFileSync(join(root, f), join(out, f)); }
  writeFileSync(join(out, "app-files.json"), list);
} else throw new Error("say app or list");
console.log(v, Object.keys(files).length + " files");
