import { webSearch } from "../src/lib/web-search";
async function main() {
const results = await webSearch("DeepSeek V4 发布", 4);
console.log("count:", results.length);
for (const r of results) console.log("-", r.title.slice(0, 48), "|", r.url.slice(0, 70), "|", r.snippet.slice(0, 50));
}
main().catch((e) => { console.error(e); process.exit(1); });