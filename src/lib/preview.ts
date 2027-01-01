import { Directory, Filesystem } from "@capacitor/filesystem";
import {
  assertNativeFilesystem,
  joinWorkspace,
  normalizeRelPath,
  readWorkspaceFile,
} from "./files";

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

const CONSOLE_HOOK = `<script>
(function () {
  function format(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.name + ": " + value.message;
    try { return JSON.stringify(value); } catch (error) { return String(value); }
  }
  function emit(level, args) {
    try {
      parent.postMessage({
        __opencodePreview: true,
        level: level,
        text: Array.prototype.map.call(args, format).join(" ")
      }, "*");
    } catch (error) {}
  }
  ["log", "info", "warn", "error", "debug"].forEach(function (level) {
    var original = console[level] ? console[level].bind(console) : function () {};
    console[level] = function () {
      emit(level, arguments);
      original.apply(null, arguments);
    };
  });
  window.addEventListener("error", function (event) {
    var where = event.lineno ? " (line " + event.lineno + ")" : "";
    emit("error", ["Uncaught " + (event.message || "error") + where]);
  });
  window.addEventListener("unhandledrejection", function (event) {
    emit("error", ["Unhandled rejection: " + format(event.reason)]);
  });
})();
</script>`;

function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

function resolveLocalRef(entryDir: string, ref: string): string | null {
  const raw = ref.trim();
  if (!raw) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return null;
  const clean = raw.split("#")[0].split("?")[0].replace(/\\/g, "/");
  if (!clean) return null;
  const combined = clean.startsWith("/")
    ? clean.slice(1)
    : entryDir
      ? `${entryDir}/${clean}`
      : clean;
  const stack: string[] = [];
  for (const part of combined.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
      continue;
    }
    stack.push(part);
  }
  return stack.join("/");
}

function getAttr(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  if (!match) return null;
  return match[2] ?? match[3] ?? match[4] ?? null;
}

function escapeScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

async function readText(workspace: string, rel: string): Promise<string | null> {
  try {
    const result = await readWorkspaceFile(workspace, rel);
    return result.content;
  } catch {
    return null;
  }
}

export async function imageDataUrl(
  workspace: string,
  rel: string,
): Promise<string | null> {
  const ext = rel.split(".").pop()?.toLowerCase() ?? "";
  try {
    if (ext === "svg") {
      const svg = await readText(workspace, rel);
      return svg === null ? null : `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
    }
    const mime = IMAGE_MIME[ext];
    if (!mime) return null;
    const result = await Filesystem.readFile({
      path: joinWorkspace(workspace, rel),
      directory: Directory.External,
    });
    const base64 = typeof result.data === "string" ? result.data : "";
    return base64 ? `data:${mime};base64,${base64}` : null;
  } catch {
    return null;
  }
}

export interface PreviewDocument {
  html: string;
  entry: string;
  inlined: string[];
  missing: string[];
}

export async function buildPreviewDocument(
  workspace: string,
  entry = "index.html",
): Promise<PreviewDocument> {
  assertNativeFilesystem();
  const entryPath = normalizeRelPath(entry) || "index.html";
  const entryDir = dirname(entryPath);
  const source = await readWorkspaceFile(workspace, entryPath);
  let html = source.content;
  const inlined: string[] = [];
  const missing: string[] = [];

  const styleTags = [...html.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]);
  for (const tag of styleTags) {
    const rel = (getAttr(tag, "rel") ?? "").toLowerCase();
    if (!rel.includes("stylesheet")) continue;
    const href = getAttr(tag, "href");
    if (!href) continue;
    const local = resolveLocalRef(entryDir, href);
    if (!local) continue;
    const css = await readText(workspace, local);
    if (css === null) {
      missing.push(local);
      continue;
    }
    html = html.replace(tag, `<style>\n${css}\n</style>`);
    inlined.push(local);
  }

  const scriptTags = [
    ...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["'][^"']+["'][^>]*>\s*<\/script>/gi),
  ].map((match) => match[0]);
  for (const tag of scriptTags) {
    const src = getAttr(tag, "src");
    if (!src) continue;
    const local = resolveLocalRef(entryDir, src);
    if (!local) continue;
    const code = await readText(workspace, local);
    if (code === null) {
      missing.push(local);
      continue;
    }
    html = html.replace(tag, `<script>\n${escapeScript(code)}\n</script>`);
    inlined.push(local);
  }

  const imageTags = [...html.matchAll(/<img\b[^>]*>/gi)].map((match) => match[0]);
  for (const tag of imageTags) {
    const src = getAttr(tag, "src");
    if (!src) continue;
    const local = resolveLocalRef(entryDir, src);
    if (!local) continue;
    const dataUrl = await imageDataUrl(workspace, local);
    if (!dataUrl) {
      missing.push(local);
      continue;
    }
    const updated = tag.replace(/\bsrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, `src="${dataUrl}"`);
    html = html.replace(tag, updated);
    inlined.push(local);
  }

  if (/<head[^>]*>/i.test(html)) {
    html = html.replace(/<head[^>]*>/i, (head) => `${head}\n${CONSOLE_HOOK}`);
  } else {
    html = `${CONSOLE_HOOK}\n${html}`;
  }

  return { html, entry: entryPath, inlined, missing };
}
