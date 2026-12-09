// Builds emoji-data.js (the "any emoji" reaction picker's list) from the emojibase-data npm package.
// Run:  npm i emojibase-data   then   node tools/emoji/build.js node_modules/emojibase-data/en/data.json emoji-data.js
// Only emoji up to version 15.0 are kept, so friends on iOS 16.4+ / recent Android see them (newer ones show as boxes).
// Skin-tone variants are left out on purpose (default yellow only) to keep the picker simple.
const fs = require("fs");
const [src, out] = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(src, "utf8"));
const NAMES = { 0: "Smileys", 1: "People", 3: "Animals & nature", 4: "Food & drink", 5: "Travel & places", 6: "Activities", 7: "Objects", 8: "Symbols", 9: "Flags" };
const ICONS = { 0: "😀", 1: "👋", 3: "🐻", 4: "🍔", 5: "🚗", 6: "⚽", 7: "💡", 8: "❤️", 9: "🏁" };
const groups = {};
data.filter(e => e.group != null && e.group !== 2 && e.version <= 15)
  .sort((a, b) => a.order - b.order)
  .forEach(e => {
    const words = [e.label, ...(e.tags || [])].join(" ").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    (groups[e.group] = groups[e.group] || []).push(e.emoji + "\t" + words);
  });
const list = Object.keys(NAMES).filter(g => groups[g]).map(g => [NAMES[g], ICONS[g], groups[g].join("\n")]);
fs.writeFileSync(out, "// Made by tools/emoji/build.js from emojibase-data (MIT). Each group: [name, tab icon, \"emoji<TAB>search words\" per line].\nwindow.EMOJI_DATA=" + JSON.stringify(list) + ";\n");
console.log(list.map(g => g[0] + ": " + g[2].split("\n").length).join(", "));
