"use client";

import { Loader2, RefreshCw, Terminal, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { buildPreviewDocument } from "@/lib/preview";

interface PreviewOverlayProps {
  workspace: string;
  onClose: () => void;
}

interface ConsoleEntry {
  id: number;
  level: string;
  text: string;
}

function levelClass(level: string): string {
  if (level === "error") return "text-red-300";
  if (level === "warn") return "text-amber-300";
  if (level === "info" || level === "debug") return "text-sky-300";
  if (level === "system") return "text-zinc-500";
  return "text-zinc-300";
}

export default function PreviewOverlay({ workspace, onClose }: PreviewOverlayProps) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [logs, setLogs] = useState<ConsoleEntry[]>([]);
  const [showConsole, setShowConsole] = useState(true);
  const [frameKey, setFrameKey] = useState(0);
  const [missing, setMissing] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const logIdRef = useRef(0);
  const consoleRef = useRef<HTMLDivElement>(null);

  const reload = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError("");
      setLogs([]);
      setMissing([]);
      try {
        const doc = await buildPreviewDocument(workspace);
        if (cancelled) return;
        setHtml(doc.html);
        setMissing(doc.missing);
        setFrameKey((value) => value + 1);
      } catch (cause) {
        if (cancelled) return;
        setHtml(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [workspace, reloadKey]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | { __opencodePreview?: boolean; level?: string; text?: string }
        | null;
      if (!data || data.__opencodePreview !== true) return;
      logIdRef.current += 1;
      const entry: ConsoleEntry = {
        id: logIdRef.current,
        level: data.level ?? "log",
        text: data.text ?? "",
      };
      setLogs((previous) => [...previous.slice(-199), entry]);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  const errorCount = logs.filter((entry) => entry.level === "error").length;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e]">
      <header className="flex items-center gap-1.5 border-b border-white/5 bg-[#0b0b0e]/95 px-2.5 pt-safe pb-2 backdrop-blur-xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭预览"
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-zinc-300 active:bg-white/10"
        >
          <X size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold tracking-tight">预览</p>
          <p className="truncate font-mono text-[11px] text-zinc-500">index.html</p>
        </div>
        <button
          type="button"
          onClick={reload}
          aria-label="刷新预览"
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-zinc-300 active:bg-white/10"
        >
          <RefreshCw size={18} />
        </button>
        <button
          type="button"
          onClick={() => setShowConsole((value) => !value)}
          aria-label="切换控制台"
          className={`press surface relative flex h-10 items-center gap-1.5 rounded-2xl px-3 text-[12.5px] font-medium ${
            showConsole ? "text-amber-300" : "text-zinc-300"
          }`}
        >
          <Terminal size={15} />
          控制台
          {errorCount > 0 && (
            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold text-white">
              {errorCount > 99 ? "99" : errorCount}
            </span>
          )}
        </button>
      </header>

      {missing.length > 0 && (
        <div className="border-b border-amber-400/15 bg-amber-400/[0.07] px-4 py-2 text-[11.5px] break-words text-amber-300">
          缺少本地文件：{missing.join("、")}
        </div>
      )}

      <div className="relative flex-1 overflow-hidden bg-white">
        {error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 bg-[#0b0b0e] px-8 text-center">
            <div className="surface flex h-14 w-14 items-center justify-center rounded-2xl text-red-300">
              <Terminal size={24} />
            </div>
            <p className="mt-1 text-[15px] font-medium text-red-300">无法打开预览</p>
            <p className="text-[12.5px] break-words whitespace-pre-wrap text-zinc-400">
              {error}
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-zinc-500">
              让助手在工作区创建一个 index.html 网页，然后点右上角刷新。
            </p>
          </div>
        ) : html ? (
          <iframe
            key={frameKey}
            srcDoc={html}
            title="应用预览"
            onLoad={() => setLoading(false)}
            className="h-full w-full border-0 bg-white"
          />
        ) : null}
        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0b0e]/70">
            <Loader2 size={22} className="animate-spin text-amber-300" />
          </div>
        )}
      </div>

      {showConsole && (
        <div className="flex h-48 shrink-0 flex-col border-t border-white/5 bg-[#0b0b0e]">
          <div className="flex items-center justify-between px-4 pt-2 pb-1">
            <span className="text-[11px] font-medium tracking-wide text-zinc-500">
              控制台输出
            </span>
            <button
              type="button"
              onClick={() => setLogs([])}
              aria-label="清空控制台"
              className="press flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] text-zinc-500 active:bg-white/10"
            >
              <Trash2 size={13} />
              清空
            </button>
          </div>
          <div
            ref={consoleRef}
            className="flex-1 overflow-y-auto px-4 pb-safe font-mono text-[11.5px] leading-relaxed"
          >
            {logs.length === 0 ? (
              <p className="py-2 text-zinc-600">暂无控制台输出</p>
            ) : (
              logs.map((entry) => (
                <p
                  key={entry.id}
                  className={`border-b border-white/[0.04] py-1.5 break-words whitespace-pre-wrap ${levelClass(entry.level)}`}
                >
                  {entry.text}
                </p>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
