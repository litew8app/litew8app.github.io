// Run after changing www/: writes version.json (version from app.js + a checksum per file).
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
const d = new URL("./www/", import.meta.url);
const version = readFileSync(new URL("app.js", d), "utf8").match(/const VERSION = "([^"]+)"/)[1];
const files = {};
for (const f of readdirSync(d).sort()) if (f !== "version.json") files[f] = createHash("sha256").update(readFileSync(new URL(f, d))).digest("hex");
writeFileSync(new URL("version.json", d), JSON.stringify({ version, files }, null, 2) + "\n");
console.log(version, Object.keys(files).join(", "));
