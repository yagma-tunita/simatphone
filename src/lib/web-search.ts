import { httpGetText } from "./native-http";

const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 16; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

function stripHtml(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function decodeBingUrl(href: string): string {
  if (!href.startsWith("http")) return href;
  if (!href.includes("bing.com/ck/a")) return href;
  const match = href.match(/[?&]u=a1([^&]+)/);
  if (!match) return href;
  try {
    let b64 = decodeURIComponent(match[1]).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    return atob(b64);
  } catch {
    return href;
  }
}

function decodeDdgUrl(href: string): string {
  try {
    if (href.startsWith("//")) href = `https:${href}`;
    const url = new URL(href);
    const target = url.searchParams.get("uddg");
    return target ? decodeURIComponent(target) : href;
  } catch {
    return href;
  }
}

async function searchBing(query: string, limit: number): Promise<SearchResult[]> {
  const url = `https://cn.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hans&count=${limit + 4}`;
  const html = await httpGetText(url, {
    "User-Agent": USER_AGENT,
    Accept: "text/html,application/xhtml+xml",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.7",
  });
  const results: SearchResult[] = [];
  const blocks = html.split(/<li[^>]*class="[^"]*b_algo[^"]*"/i).slice(1);
  for (const block of blocks) {
    if (results.length >= limit) break;
    const headingMatch = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (!headingMatch) continue;
    const hrefPattern = /<a[^>]*\bhref="([^"]+)"[^>]*>/gi;
    const beforeHeading = block.slice(0, headingMatch.index ?? 0);
    let href = "";
    let anchor: RegExpExecArray | null;
    while ((anchor = hrefPattern.exec(beforeHeading)) !== null) {
      if (anchor[1].startsWith("http")) {
        href = anchor[1];
        break;
      }
    }
    if (!href) {
      hrefPattern.lastIndex = 0;
      while ((anchor = hrefPattern.exec(block)) !== null) {
        if (anchor[1].startsWith("http")) {
          href = anchor[1];
          break;
        }
      }
    }
    if (!href) continue;
    const title = stripHtml(headingMatch[1]);
    const snippetMatch =
      block.match(/<p[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i) ||
      block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const snippet = snippetMatch ? stripHtml(snippetMatch[1]) : "";
    if (!title) continue;
    results.push({ title, url: decodeBingUrl(decodeEntities(href)), snippet });
  }
  return results;
}

async function searchDuckDuckGo(query: string, limit: number): Promise<SearchResult[]> {
  const html = await httpGetText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    "User-Agent": USER_AGENT,
    Accept: "text/html",
  });
  const results: SearchResult[] = [];
  const linkRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRegex =
    /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippets: string[] = [];
  let snippetMatch: RegExpExecArray | null;
  while ((snippetMatch = snippetRegex.exec(html)) !== null) {
    snippets.push(stripHtml(snippetMatch[1]));
  }
  let linkMatch: RegExpExecArray | null;
  let index = 0;
  while ((linkMatch = linkRegex.exec(html)) !== null && results.length < limit) {
    const href = decodeEntities(linkMatch[1]);
    const title = stripHtml(linkMatch[2]);
    if (!title) {
      index += 1;
      continue;
    }
    results.push({
      title,
      url: decodeDdgUrl(href),
      snippet: snippets[index] ?? "",
    });
    index += 1;
  }
  return results;
}

export async function webSearch(query: string, limit = 6): Promise<SearchResult[]> {
  const clean = query.trim();
  if (!clean) throw new Error("query must not be empty.");
  const max = Math.max(1, Math.min(limit, 10));
  let results: SearchResult[] = [];
  try {
    results = await searchBing(clean, max);
  } catch {
    results = [];
  }
  if (results.length === 0) {
    try {
      results = await searchDuckDuckGo(clean, max);
    } catch {
      results = [];
    }
  }
  return results;
}

export function formatSearchResults(results: SearchResult[]): string {
  if (results.length === 0) return "No search results. Try different keywords or fetch a known URL directly.";
  return results
    .map(
      (item, index) =>
        `${index + 1}. ${item.title}\n   ${item.url}\n   ${item.snippet || "(no snippet)"}`,
    )
    .join("\n");
}
