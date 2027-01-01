"use client";

import {
  ArrowLeft,
  ChevronRight,
  Eye,
  File as FileIcon,
  FileSpreadsheet,
  FileText,
  FileType,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteWorkspacePath,
  isImagePath,
  isTextPath,
  listWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
  type FileEntry,
} from "@/lib/files";
import { imageDataUrl } from "@/lib/preview";
import DocumentView from "./DocumentView";
import Markdown from "./Markdown";

interface FileBrowserProps {
  workspace: string;
  onClose: () => void;
}

interface EditorState {
  path: string;
  content: string;
  original: string;
  saving: boolean;
  error: string;
  preview: boolean;
}

interface ImageState {
  path: string;
  dataUrl: string;
}

function joinPath(dir: string, name: string): string {
  const clean = name.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  return dir ? `${dir}/${clean}` : clean;
}

function formatSize(bytes?: number): string {
  if (bytes === undefined) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function iconFor(path: string, isDir: boolean) {
  if (isDir) return { Icon: Folder, className: "text-amber-300" };
  if (isImagePath(path)) return { Icon: ImageIcon, className: "text-pink-300" };
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "xlsx" || ext === "xls" || ext === "csv") {
    return { Icon: FileSpreadsheet, className: "text-emerald-300" };
  }
  if (ext === "pptx") return { Icon: FileType, className: "text-orange-300" };
  if (ext === "docx" || ext === "pdf") return { Icon: FileType, className: "text-sky-300" };
  if (ext === "md" || ext === "markdown") return { Icon: FileText, className: "text-violet-300" };
  if (isTextPath(path)) return { Icon: FileText, className: "text-zinc-300" };
  return { Icon: FileIcon, className: "text-zinc-400" };
}

export default function FileBrowser({ workspace, onClose }: FileBrowserProps) {
  const [cwd, setCwd] = useState("");
  const [allEntries, setAllEntries] = useState<FileEntry[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [imageView, setImageView] = useState<ImageState | null>(null);
  const [docPath, setDocPath] = useState<string | null>(null);

  const reload = useCallback(() => setReloadKey((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setListLoading(true);
      setListError("");
      try {
        const entries = await listWorkspace(workspace, cwd);
        if (cancelled) return;
        setAllEntries(entries);
      } catch (cause) {
        if (cancelled) return;
        setAllEntries([]);
        setListError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setListLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [workspace, cwd, reloadKey]);

  const entries = useMemo(() => {
    const prefix = cwd ? `${cwd}/` : "";
    const direct = allEntries.filter((entry) => {
      const rel =
        prefix && entry.path.startsWith(prefix) ? entry.path.slice(prefix.length) : entry.path;
      return rel && !rel.includes("/");
    });
    return direct.sort((a, b) => {
      if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
  }, [allEntries, cwd]);

  const parentDir = cwd.includes("/") ? cwd.slice(0, cwd.lastIndexOf("/")) : "";

  const openEntry = async (entry: FileEntry) => {
    setNotice("");
    if (entry.type === "directory") {
      setCwd(entry.path);
      return;
    }
    const ext = entry.path.split(".").pop()?.toLowerCase() ?? "";
    if (["docx", "xlsx", "xls", "pptx", "pdf"].includes(ext)) {
      setDocPath(entry.path);
      return;
    }
    if (isImagePath(entry.path)) {
      try {
        const url = await imageDataUrl(workspace, entry.path);
        if (url) {
          setImageView({ path: entry.path, dataUrl: url });
        } else {
          setNotice(`无法显示 ${entry.path}`);
        }
      } catch (cause) {
        setNotice(cause instanceof Error ? cause.message : String(cause));
      }
      return;
    }
    if (!isTextPath(entry.path)) {
      setNotice(`${entry.path} 是二进制文件，无法在这里编辑`);
      return;
    }
    try {
      const result = await readWorkspaceFile(workspace, entry.path);
      setEditor({
        path: entry.path,
        content: result.content,
        original: result.content,
        saving: false,
        error: result.truncated ? "文件较大，只显示了前面的一部分内容。" : "",
        preview: false,
      });
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const saveEditor = async () => {
    if (!editor) return;
    setEditor({ ...editor, saving: true, error: "" });
    try {
      await writeWorkspaceFile(workspace, editor.path, editor.content);
      setEditor((current) =>
        current
          ? { ...current, original: current.content, saving: false, error: "" }
          : current,
      );
      reload();
    } catch (cause) {
      setEditor((current) =>
        current
          ? {
              ...current,
              saving: false,
              error: cause instanceof Error ? cause.message : String(cause),
            }
          : current,
      );
    }
  };

  const createFile = async () => {
    const name = newName.trim();
    if (!name) return;
    const path = joinPath(cwd, name);
    try {
      await writeWorkspaceFile(workspace, path, "");
      setCreating(false);
      setNewName("");
      reload();
      setEditor({
        path,
        content: "",
        original: "",
        saving: false,
        error: "",
        preview: false,
      });
    } catch (cause) {
      setListError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const removeEntry = async (entry: FileEntry) => {
    if (!window.confirm(`确定删除 ${entry.path} 吗？`)) return;
    try {
      await deleteWorkspacePath(workspace, entry.path);
      reload();
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const editing = editor !== null;
  const viewingImage = imageView !== null;
  const isDirty = editor ? editor.content !== editor.original : false;
  const isMarkdown = editor ? /\.(md|markdown)$/i.test(editor.path) : false;

  if (docPath) {
    return (
      <DocumentView workspace={workspace} path={docPath} onClose={() => setDocPath(null)} />
    );
  }

  const headerButton =
    "press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-zinc-300 active:bg-white/10";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e]">
      <header className="flex items-center gap-1.5 border-b border-white/5 bg-[#0b0b0e]/95 px-2.5 pt-safe pb-2 backdrop-blur-xl">
        {editing ? (
          <button
            type="button"
            onClick={() => setEditor(null)}
            aria-label="返回文件列表"
            className={headerButton}
          >
            <ArrowLeft size={20} />
          </button>
        ) : viewingImage ? (
          <button
            type="button"
            onClick={() => setImageView(null)}
            aria-label="返回文件列表"
            className={headerButton}
          >
            <ArrowLeft size={20} />
          </button>
        ) : (
          <button type="button" onClick={onClose} aria-label="关闭文件" className={headerButton}>
            <X size={20} />
          </button>
        )}

        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold tracking-tight">
            {editing ? "编辑器" : viewingImage ? "图片" : "文件"}
          </p>
          <p className="truncate font-mono text-[11px] text-zinc-500">
            {editing
              ? editor.path
              : viewingImage
                ? imageView.path
                : `${workspace}${cwd ? `/${cwd}` : ""}`}
          </p>
        </div>

        {editing ? (
          <>
            {isMarkdown && (
              <button
                type="button"
                onClick={() =>
                  setEditor((current) =>
                    current ? { ...current, preview: !current.preview } : current,
                  )
                }
                aria-label={editor.preview ? "编辑 Markdown" : "预览 Markdown"}
                className={`press surface flex h-10 items-center gap-1.5 rounded-2xl px-3 text-[12.5px] font-medium ${
                  editor.preview ? "text-amber-300" : "text-zinc-300"
                }`}
              >
                {editor.preview ? <Pencil size={14} /> : <Eye size={14} />}
                {editor.preview ? "编辑" : "预览"}
              </button>
            )}
            <button
              type="button"
              onClick={saveEditor}
              disabled={!isDirty || editor.saving}
              aria-label="保存文件"
              className="brand-gradient press flex h-10 shrink-0 items-center gap-1.5 rounded-2xl px-4 text-[13px] font-semibold text-zinc-950 shadow-[0_4px_14px_rgba(245,158,11,0.25)] disabled:bg-none disabled:bg-white/5 disabled:text-zinc-600 disabled:shadow-none"
            >
              {editor.saving ? (
                <Loader2 size={15} className="animate-spin" />
              ) : (
                <Save size={15} />
              )}
              保存
            </button>
          </>
        ) : viewingImage ? null : (
          <>
            <button type="button" onClick={reload} aria-label="刷新文件" className={headerButton}>
              <RefreshCw size={18} />
            </button>
            <button
              type="button"
              onClick={() => setCreating((value) => !value)}
              aria-label="新建文件"
              className={`press flex h-10 items-center gap-1.5 rounded-2xl px-3 text-[12.5px] font-medium ${
                creating ? "brand-gradient text-zinc-950" : "surface text-zinc-200"
              }`}
            >
              <Plus size={15} strokeWidth={2.6} />
              新建
            </button>
          </>
        )}
      </header>

      {editing ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {editor.error ? (
            <div className="border-b border-amber-400/15 bg-amber-400/[0.07] px-4 py-2 text-[11.5px] break-words text-amber-300">
              {editor.error}
            </div>
          ) : null}
          {editor.preview ? (
            <div className="flex-1 overflow-y-auto px-4 py-4">
              {editor.content.trim() ? (
                <Markdown content={editor.content} />
              ) : (
                <p className="text-[13px] text-zinc-500">还没有内容可以预览</p>
              )}
            </div>
          ) : (
            <textarea
              value={editor.content}
              onChange={(event) =>
                setEditor((current) =>
                  current ? { ...current, content: event.target.value } : current,
                )
              }
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-h-0 flex-1 resize-none bg-[#0b0b0e] px-4 py-4 font-mono text-[13px] leading-relaxed text-zinc-100 outline-none"
            />
          )}
          <div className="flex items-center justify-between border-t border-white/5 px-4 py-2 pb-safe text-[11.5px] text-zinc-500">
            <span>{editor.content.length} 字符</span>
            <span
              className={
                isDirty
                  ? "rounded-full bg-amber-400/15 px-2 py-0.5 text-amber-300"
                  : "rounded-full bg-emerald-400/10 px-2 py-0.5 text-emerald-300"
              }
            >
              {isDirty ? "未保存" : "已保存"}
            </span>
          </div>
        </div>
      ) : viewingImage ? (
        <div className="flex flex-1 items-center justify-center overflow-auto bg-[#0d0d11] p-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageView.dataUrl}
            alt={imageView.path}
            className="max-h-full max-w-full rounded-xl object-contain"
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {creating && (
            <div className="flex items-center gap-2 border-b border-white/5 bg-white/[0.03] px-3 py-2.5">
              <input
                type="text"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                placeholder="文件名，如 notes/todo.md"
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/30 px-4 py-2.5 font-mono text-[14px] text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-amber-400/60"
              />
              <button
                type="button"
                onClick={createFile}
                disabled={!newName.trim()}
                className="brand-gradient press shrink-0 rounded-2xl px-4 py-2.5 text-[13px] font-semibold text-zinc-950 disabled:bg-none disabled:bg-white/5 disabled:text-zinc-600"
              >
                创建
              </button>
            </div>
          )}

          {listError ? (
            <div className="border-b border-red-400/20 bg-red-500/10 px-4 py-2 text-[12px] break-words whitespace-pre-wrap text-red-300">
              {listError}
            </div>
          ) : null}
          {notice ? (
            <div className="border-b border-amber-400/15 bg-amber-400/[0.07] px-4 py-2 text-[12px] break-words text-amber-300">
              {notice}
            </div>
          ) : null}

          <div className="flex-1 overflow-y-auto px-3 py-3 pb-safe">
            {cwd && (
              <button
                type="button"
                onClick={() => setCwd(parentDir)}
                className="press mb-2 flex w-full items-center gap-2.5 rounded-2xl px-3.5 py-3 text-left text-[14px] text-zinc-400 active:bg-white/[0.05]"
              >
                <ArrowLeft size={16} />
                <span className="font-mono">返回上一级</span>
              </button>
            )}
            {listLoading && entries.length === 0 ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 size={22} className="animate-spin text-amber-300" />
              </div>
            ) : entries.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-14 text-center">
                <div className="surface flex h-14 w-14 items-center justify-center rounded-2xl text-zinc-500">
                  <FolderOpen size={24} />
                </div>
                <p className="mt-4 text-[14px] text-zinc-300">这个文件夹是空的</p>
                <p className="mt-1.5 text-[12px] leading-relaxed text-zinc-500">
                  点右上角“新建”创建文件，或者直接在对话里让助手帮你写一个。
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {entries.map((entry) => {
                  const isDir = entry.type === "directory";
                  const { Icon, className } = iconFor(entry.path, isDir);
                  const name = entry.path.split("/").pop() ?? entry.path;
                  return (
                    <div
                      key={entry.path}
                      className="surface flex items-center gap-1 rounded-2xl pr-1.5 transition-colors active:bg-white/[0.06]"
                    >
                      <button
                        type="button"
                        onClick={() => openEntry(entry)}
                        className="flex min-w-0 flex-1 items-center gap-3 px-3.5 py-3 text-left"
                      >
                        <Icon size={19} className={`shrink-0 ${className}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] text-zinc-100">
                            {name}
                          </span>
                          {!isDir && (
                            <span className="mt-0.5 block text-[11px] text-zinc-500">
                              {formatSize(entry.size)}
                            </span>
                          )}
                        </span>
                        {isDir && (
                          <ChevronRight size={16} className="shrink-0 text-zinc-600" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEntry(entry)}
                        aria-label={`删除 ${entry.path}`}
                        className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-600 active:bg-white/10 active:text-red-400"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
