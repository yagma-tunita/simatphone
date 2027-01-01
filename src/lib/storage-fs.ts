import { Capacitor, registerPlugin } from "@capacitor/core";

interface ExternalItem {
  name: string;
  type: string;
  size: number;
  mtime: number;
}

interface StoragePlugin {
  hasAccess(): Promise<{ access: boolean }>;
  request(): Promise<void>;
  listDir(options: { path: string }): Promise<{ path: string; items: ExternalItem[] }>;
  readText(options: { path: string }): Promise<{ path: string; text: string; truncated: boolean; bytes: number }>;
  writeText(options: { path: string; text: string }): Promise<{ path: string; bytes: number }>;
  deletePath(options: { path: string }): Promise<{ path: string; deleted: boolean }>;
}

const Storage = registerPlugin<StoragePlugin>("Storage");

function ensureNative(): void {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("访问外部文件夹仅支持 Android 应用。");
  }
}

export async function hasAllFilesAccess(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const result = await Storage.hasAccess();
    return result.access;
  } catch {
    return false;
  }
}

export async function requestAllFilesAccess(): Promise<void> {
  ensureNative();
  await Storage.request();
}

export interface ExternalDirEntry {
  name: string;
  type: "file" | "directory";
  size: number;
  mtime: number;
}

export async function listExternalDir(path: string): Promise<ExternalDirEntry[]> {
  ensureNative();
  const result = await Storage.listDir({ path });
  return result.items.map((item) => ({
    name: item.name,
    type: item.type === "directory" ? "directory" : "file",
    size: item.size,
    mtime: item.mtime,
  }));
}

export async function readExternalText(
  path: string,
): Promise<{ text: string; truncated: boolean; bytes: number }> {
  ensureNative();
  const result = await Storage.readText({ path });
  return { text: result.text, truncated: result.truncated, bytes: result.bytes };
}

export async function writeExternalText(path: string, text: string): Promise<{ bytes: number }> {
  ensureNative();
  const result = await Storage.writeText({ path, text });
  return { bytes: result.bytes };
}

export async function deleteExternalPath(path: string): Promise<boolean> {
  ensureNative();
  const result = await Storage.deletePath({ path });
  return result.deleted;
}
