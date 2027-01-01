"use client";

import { App as CapacitorApp } from "@capacitor/app";
import {
  ArrowRight,
  Braces,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Menu,
  Play,
  Settings as SettingsIcon,
  Smartphone,
  SquarePen,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runAgent } from "@/lib/agent";
import { AbortHandle } from "@/lib/llm";
import { bringAppToFront, consumePhoneControlUsed } from "@/lib/phone-control";
import { loadSessions, loadSettings, saveSessions, saveSettings } from "@/lib/storage";
import {
  ChatMessage,
  DEFAULT_SETTINGS,
  Session,
  Settings,
  createSession,
  newId,
} from "@/lib/types";
import Composer from "./Composer";
import FileBrowser from "./FileBrowser";
import MessageItem from "./MessageItem";
import PreviewOverlay from "./PreviewOverlay";
import SessionsDrawer from "./SessionsDrawer";
import SettingsSheet from "./SettingsSheet";

const SUGGESTIONS = [
  {
    icon: Globe,
    title: "做一个网页应用",
    subtitle: "写一个计算器网页并在手机上运行预览",
    prompt: "在 index.html 写一个美观实用的计算器网页应用，并在需要时打印调试日志。",
    tone: "text-sky-300 bg-sky-400/10",
  },
  {
    icon: FileText,
    title: "写一份 Word 文档",
    subtitle: "生成排版规范的 .docx 周报或方案",
    prompt: "帮我写一份本周工作周报，保存为 docs/report.docx。",
    tone: "text-amber-300 bg-amber-400/10",
  },
  {
    icon: FileSpreadsheet,
    title: "整理一份表格",
    subtitle: "生成或修改 .xlsx 表格数据",
    prompt: "帮我做一个简单的记账表格 expenses.xlsx，包含示例数据。",
    tone: "text-emerald-300 bg-emerald-400/10",
  },
  {
    icon: Smartphone,
    title: "操作我的手机",
    subtitle: "读取屏幕、点击、输入，帮你操作其他应用",
    prompt: "先看看我现在手机屏幕上显示的是什么。",
    tone: "text-rose-300 bg-rose-400/10",
  },
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>({ ...DEFAULT_SETTINGS });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const abortRef = useRef<AbortHandle | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [loadedSettings, loadedSessions] = await Promise.all([
        loadSettings(),
        loadSessions(),
      ]);
      if (cancelled) return;
      setSettings(loadedSettings);
      if (loadedSessions.length > 0) {
        setSessions(loadedSessions);
        setActiveId(loadedSessions[0].id);
      } else {
        const session = createSession();
        setSessions([session]);
        setActiveId(session.id);
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      saveSessions(sessions).catch(() => {});
    }, 400);
    return () => clearTimeout(timer);
  }, [sessions, ready]);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      saveSettings(settings).catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [settings, ready]);

  useEffect(() => {
    if (!drawerOpen && !settingsOpen && !previewOpen && !filesOpen) return;
    const onBack = () => {
      setDrawerOpen(false);
      setSettingsOpen(false);
      setPreviewOpen(false);
      setFilesOpen(false);
    };
    const listener = CapacitorApp.addListener("backButton", onBack);
    return () => {
      listener.then((handle) => handle.remove()).catch(() => {});
    };
  }, [drawerOpen, settingsOpen, previewOpen, filesOpen]);

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeId) ?? null,
    [sessions, activeId],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeSession?.messages, activeSession?.messages.length]);

  const updateSession = useCallback((updated: Session) => {
    setSessions((prev) =>
      prev.map((session) => (session.id === updated.id ? updated : session)),
    );
  }, []);

  const sendMessage = useCallback(
    async (text: string) => {
      if (!activeSession || busy) return;
      if (!settings.apiKey.trim()) {
        setSettingsOpen(true);
        return;
      }

      const userMessage: ChatMessage = {
        id: newId(),
        role: "user",
        content: text,
        createdAt: Date.now(),
      };
      const sessionWithUser: Session = {
        ...activeSession,
        title:
          activeSession.title === "新会话"
            ? text.trim().replace(/\s+/g, " ").slice(0, 42) || "新会话"
            : activeSession.title,
        updatedAt: Date.now(),
        messages: [...activeSession.messages, userMessage],
      };
      updateSession(sessionWithUser);

      const abort: AbortHandle = {
        aborted: false,
        abort: () => {
          abort.aborted = true;
        },
      };
      abortRef.current = abort;
      setBusy(true);
      try {
        await runAgent({
          session: sessionWithUser,
          settings,
          onUpdate: updateSession,
          abort,
        });
      } finally {
        if (abortRef.current === abort) abortRef.current = null;
        setBusy(false);
        if (consumePhoneControlUsed()) {
          void bringAppToFront();
        }
      }
    },
    [activeSession, busy, settings, updateSession],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const newSession = useCallback(() => {
    const session = createSession();
    setSessions((prev) => [session, ...prev]);
    setActiveId(session.id);
    setDrawerOpen(false);
  }, []);

  const selectSession = useCallback((id: string) => {
    setActiveId(id);
    setDrawerOpen(false);
  }, []);

  const deleteSession = useCallback((id: string) => {
    setSessions((prev) => {
      const next = prev.filter((session) => session.id !== id);
      if (next.length === 0) {
        const fresh = createSession();
        setActiveId(fresh.id);
        return [fresh];
      }
      setActiveId((current) => {
        if (current === id) return next[0].id;
        return current;
      });
      return next;
    });
  }, []);

  const messages = useMemo(() => activeSession?.messages ?? [], [activeSession]);
  const toolResults = useMemo(() => {
    const map = new Map<string, ChatMessage>();
    for (const message of messages) {
      if (message.role === "tool" && message.toolCallId) {
        map.set(message.toolCallId, message);
      }
    }
    return map;
  }, [messages]);

  const visibleMessages = useMemo(
    () => messages.filter((message) => message.role !== "tool"),
    [messages],
  );

  const streaming = busy;
  const hasKey = Boolean(settings.apiKey.trim());

  return (
    <div className="app-bg relative flex h-dvh flex-col overflow-hidden text-zinc-100">
      <header className="relative z-10 flex items-center gap-2 px-3 pt-safe pb-2.5">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="会话列表"
          className="press surface flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl text-zinc-300"
        >
          <Menu size={19} />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="brand-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl text-zinc-950 shadow-[0_4px_14px_rgba(245,158,11,0.3)]">
            <Braces size={18} strokeWidth={2.6} />
          </div>
          <div className="min-w-0">
            <p className="text-[16px] leading-tight font-semibold tracking-tight">
              simat<span className="brand-text">phone</span>
            </p>
            <p className="mt-0.5 truncate text-[11px] text-zinc-500">
              <span className="font-mono text-amber-300/80">{settings.model}</span>
              <span className="mx-1 text-zinc-700">·</span>
              {activeSession?.title ?? "新会话"}
            </p>
          </div>
        </div>

        <div className="surface flex shrink-0 items-center gap-0.5 rounded-2xl p-1">
          <button
            type="button"
            onClick={() => setFilesOpen(true)}
            aria-label="文件"
            className="press flex h-8 w-8 items-center justify-center rounded-xl text-zinc-300 active:bg-white/10"
          >
            <FolderOpen size={17} />
          </button>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            aria-label="运行预览"
            className="press flex h-8 w-8 items-center justify-center rounded-xl text-amber-300 active:bg-white/10"
          >
            <Play size={16} />
          </button>
          <button
            type="button"
            onClick={newSession}
            aria-label="新会话"
            className="press flex h-8 w-8 items-center justify-center rounded-xl text-zinc-300 active:bg-white/10"
          >
            <SquarePen size={16} />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="设置"
            className="press flex h-8 w-8 items-center justify-center rounded-xl text-zinc-300 active:bg-white/10"
          >
            <SettingsIcon size={17} />
          </button>
        </div>
      </header>

      <main ref={scrollRef} className="relative z-10 flex-1 overflow-y-auto overscroll-contain">
        <div className="mx-auto w-full max-w-2xl px-4 py-4">
          {!ready ? (
            <div className="py-20 text-center text-[13px] text-zinc-500">加载中…</div>
          ) : visibleMessages.length === 0 ? (
            <div className="fade-up flex flex-col items-center pt-8 text-center">
              <div className="brand-gradient flex h-16 w-16 items-center justify-center rounded-[22px] text-zinc-950 shadow-[0_10px_36px_rgba(245,158,11,0.35)]">
                <Braces size={30} strokeWidth={2.4} />
              </div>
              <h1 className="mt-5 text-[24px] font-semibold tracking-tight">
                有什么可以帮你？
              </h1>
              <p className="mt-2 max-w-[300px] text-[13.5px] leading-relaxed text-zinc-400">
                我是运行在这台手机上的编程助手，可以写网页应用、生成文档和表格、
                运行脚本，还能通过无障碍服务帮你操作手机上的其他应用。
              </p>
              {!hasKey && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="brand-gradient press mt-5 rounded-2xl px-5 py-3 text-[14px] font-semibold text-zinc-950 shadow-[0_6px_20px_rgba(245,158,11,0.3)]"
                >
                  添加 API 密钥开始使用
                </button>
              )}
              <div className="mt-7 flex w-full max-w-md flex-col gap-2.5">
                {SUGGESTIONS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => sendMessage(item.prompt)}
                    className="surface press flex w-full items-center gap-3.5 rounded-2xl px-4 py-3.5 text-left"
                  >
                    <span
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.tone}`}
                    >
                      <item.icon size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-medium text-zinc-100">
                        {item.title}
                      </span>
                      <span className="mt-0.5 block truncate text-[12px] text-zinc-500">
                        {item.subtitle}
                      </span>
                    </span>
                    <ArrowRight size={16} className="shrink-0 text-zinc-600" />
                  </button>
                ))}
              </div>
              <div className="mt-6 flex items-center gap-1.5 rounded-full border border-white/5 px-3 py-1.5 text-[11px] text-zinc-500">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Node.js · 本地文件 · 文档 · 网页预览 · 手机控制
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {visibleMessages.map((message, index) => (
                <MessageItem
                  key={message.id}
                  message={message}
                  toolResults={toolResults}
                  streaming={
                    streaming &&
                    message.role === "assistant" &&
                    index === visibleMessages.length - 1
                  }
                />
              ))}
            </div>
          )}
        </div>
      </main>

      <div className="relative z-10">
        <Composer busy={busy} disabled={!ready} onSend={sendMessage} onStop={stop} />
      </div>

      <SessionsDrawer
        open={drawerOpen}
        sessions={sessions}
        activeId={activeId}
        onClose={() => setDrawerOpen(false)}
        onSelect={selectSession}
        onNew={newSession}
        onDelete={deleteSession}
      />

      {filesOpen && (
        <FileBrowser workspace={settings.workspace} onClose={() => setFilesOpen(false)} />
      )}

      {previewOpen && (
        <PreviewOverlay workspace={settings.workspace} onClose={() => setPreviewOpen(false)} />
      )}

      {settingsOpen && (
        <SettingsSheet
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={(next) => {
            setSettings(next);
            setSettingsOpen(false);
          }}
        />
      )}
    </div>
  );
}
