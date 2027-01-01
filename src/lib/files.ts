import { Capacitor } from "@capacitor/core";
import { Directory, Encoding, Filesystem } from "@capacitor/filesystem";

const DIRECTORY = Directory.External;
const MAX_READ_CHARS = 60000;
const MAX_LIST_ENTRIES = 400;
const MAX_LIST_DEPTH = 3;
const MAX_SEARCH_MATCHES = 100;
const BINARY_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "pdf",
  "zip",
  "apk",
  "jar",
  "mp3",
  "mp4",
  "wav",
  "ogg",
  "docx",
  "xlsx",
  "pptx",
  "wasm",
]);

export function assertNativeFilesystem(): void {
  if (!Capacitor.isNativePlatform()) {
    throw new Error(
      "Workspace file tools are only available in the Android app build.",
    );
  }
}

export function normalizeRelPath(input: string | undefined | null): string {
  const raw = (input ?? "").trim().replace(/\\/g, "/");
  if (!raw || raw === "." || raw === "/") return "";
  const parts = raw.split("/").filter((part) => part && part !== ".");
  const stack: string[] = [];
  for (const part of parts) {
    if (part === "..") {
      throw new Error("Path must stay inside the workspace folder.");
    }
    stack.push(part);
  }
  return stack.join("/");
}

export function joinWorkspace(workspace: string, rel: string): string {
  const root = normalizeRelPath(workspace) || "opencode";
  return rel ? `${root}/${rel}` : root;
}

function parentOf(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

export interface FileEntry {
  path: string;
  type: "file" | "directory";
  size?: number;
}

export async function listWorkspace(
  workspace: string,
  relInput?: string,
): Promise<FileEntry[]> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  const base = joinWorkspace(workspace, rel);
  const entries: FileEntry[] = [];

  async function walk(dirPath: string, dirRel: string, depth: number) {
    if (entries.length >= MAX_LIST_ENTRIES) return;
    let result;
    try {
      result = await Filesystem.readdir({ path: dirPath, directory: DIRECTORY });
    } catch {
      return;
    }
    for (const item of result.files) {
      if (entries.length >= MAX_LIST_ENTRIES) return;
      const itemRel = dirRel ? `${dirRel}/${item.name}` : item.name;
      const isDir = item.type === "directory";
      entries.push({
        path: itemRel,
        type: isDir ? "directory" : "file",
        size: typeof item.size === "number" ? item.size : undefined,
      });
      if (isDir && depth < MAX_LIST_DEPTH) {
        await walk(`${dirPath}/${item.name}`, itemRel, depth + 1);
      }
    }
  }

  await walk(base, rel, 0);
  return entries;
}

export async function readWorkspaceFile(
  workspace: string,
  relInput: string,
): Promise<{ content: string; truncated: boolean; path: string }> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  if (!rel) throw new Error("A file path is required.");
  const path = joinWorkspace(workspace, rel);
  const res = await Filesystem.readFile({
    path,
    directory: DIRECTORY,
    encoding: Encoding.UTF8,
  });
  const content = typeof res.data === "string" ? res.data : "";
  if (content.length > MAX_READ_CHARS) {
    return {
      content: content.slice(0, MAX_READ_CHARS),
      truncated: true,
      path: rel,
    };
  }
  return { content, truncated: false, path: rel };
}

export async function writeWorkspaceFile(
  workspace: string,
  relInput: string,
  content: string,
): Promise<{ path: string; bytes: number }> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  if (!rel) throw new Error("A file path is required.");
  const path = joinWorkspace(workspace, rel);
  const parent = parentOf(path);
  if (parent) {
    await Filesystem.mkdir({ path: parent, directory: DIRECTORY, recursive: true });
  }
  await Filesystem.writeFile({
    path,
    data: content,
    directory: DIRECTORY,
    encoding: Encoding.UTF8,
    recursive: true,
  });
  return { path: rel, bytes: new TextEncoder().encode(content).length };
}

export async function editWorkspaceFile(
  workspace: string,
  relInput: string,
  oldString: string,
  newString: string,
  replaceAll = false,
): Promise<{ path: string; replacements: number }> {
  assertNativeFilesystem();
  if (!oldString) throw new Error("old_string must not be empty.");
  const { content } = await readWorkspaceFile(workspace, relInput);
  const occurrences = content.split(oldString).length - 1;
  if (occurrences === 0) {
    throw new Error("old_string was not found in the file.");
  }
  if (occurrences > 1 && !replaceAll) {
    throw new Error(
      `old_string matched ${occurrences} times. Provide more context or set replace_all.`,
    );
  }
  const updated = replaceAll
    ? content.split(oldString).join(newString)
    : content.replace(oldString, newString);
  const written = await writeWorkspaceFile(workspace, relInput, updated);
  return { path: written.path, replacements: replaceAll ? occurrences : 1 };
}

export function isImagePath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"].includes(ext);
}

export function isTextPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return !BINARY_EXTENSIONS.has(ext);
}

export async function renameWorkspacePath(
  workspace: string,
  fromInput: string,
  toInput: string,
): Promise<{ from: string; to: string }> {
  assertNativeFilesystem();
  const from = normalizeRelPath(fromInput);
  const to = normalizeRelPath(toInput);
  if (!from || !to) throw new Error("Both source and destination paths are required.");
  const fromPath = joinWorkspace(workspace, from);
  const toPath = joinWorkspace(workspace, to);
  const parent = parentOf(toPath);
  if (parent) {
    await Filesystem.mkdir({ path: parent, directory: DIRECTORY, recursive: true });
  }
  await Filesystem.rename({
    from: fromPath,
    to: toPath,
    directory: DIRECTORY,
    toDirectory: DIRECTORY,
  });
  return { from, to };
}

export interface SearchMatch {
  path: string;
  line: number;
  text: string;
}

export async function searchWorkspace(
  workspace: string,
  query: string,
  relInput?: string,
): Promise<{ matches: SearchMatch[]; truncated: boolean }> {
  assertNativeFilesystem();
  const needle = query.trim().toLowerCase();
  if (!needle) throw new Error("query must not be empty.");
  const entries = await listWorkspace(workspace, relInput);
  const matches: SearchMatch[] = [];
  let truncated = false;
  for (const entry of entries) {
    if (entry.type !== "file") continue;
    if (!isTextPath(entry.path)) continue;
    if (matches.length >= MAX_SEARCH_MATCHES) {
      truncated = true;
      break;
    }
    let content: string;
    try {
      content = (await readWorkspaceFile(workspace, entry.path)).content;
    } catch {
      continue;
    }
    const lines = content.split("\n");
    for (let index = 0; index < lines.length; index++) {
      if (!lines[index].toLowerCase().includes(needle)) continue;
      matches.push({
        path: entry.path,
        line: index + 1,
        text: lines[index].trim().slice(0, 200),
      });
      if (matches.length >= MAX_SEARCH_MATCHES) {
        truncated = true;
        break;
      }
    }
  }
  return { matches, truncated };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function readWorkspaceBinary(
  workspace: string,
  relInput: string,
): Promise<Uint8Array> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  if (!rel) throw new Error("A file path is required.");
  const result = await Filesystem.readFile({
    path: joinWorkspace(workspace, rel),
    directory: DIRECTORY,
  });
  if (typeof result.data !== "string") throw new Error("Unexpected file data.");
  return base64ToBytes(result.data);
}

export async function writeWorkspaceBinary(
  workspace: string,
  relInput: string,
  bytes: Uint8Array,
): Promise<{ path: string; bytes: number }> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  if (!rel) throw new Error("A file path is required.");
  const path = joinWorkspace(workspace, rel);
  const parent = parentOf(path);
  if (parent) {
    await Filesystem.mkdir({ path: parent, directory: DIRECTORY, recursive: true });
  }
  await Filesystem.writeFile({
    path,
    data: bytesToBase64(bytes),
    directory: DIRECTORY,
    recursive: true,
  });
  return { path: rel, bytes: bytes.length };
}

export async function deleteWorkspacePath(
  workspace: string,
  relInput: string,
): Promise<{ path: string }> {
  assertNativeFilesystem();
  const rel = normalizeRelPath(relInput);
  if (!rel) throw new Error("A path is required.");
  const path = joinWorkspace(workspace, rel);
  const stat = await Filesystem.stat({ path, directory: DIRECTORY });
  if (stat.type === "directory") {
    await Filesystem.rmdir({ path, directory: DIRECTORY, recursive: true });
  } else {
    await Filesystem.deleteFile({ path, directory: DIRECTORY });
  }
  return { path: rel };
}
