"use client";

import { Plus, Trash2, X } from "lucide-react";
import { Session } from "@/lib/types";

interface SessionsDrawerProps {
  open: boolean;
  sessions: Session[];
  activeId: string | null;
  onClose: () => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function SessionsDrawer({
  open,
  sessions,
  activeId,
  onClose,
  onSelect,
  onNew,
  onDelete,
}: SessionsDrawerProps) {
  if (!open) return null;

  const sorted = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="fixed inset-0 z-40">
      <button
        type="button"
        aria-label="关闭会话列表"
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <aside className="sheet-up relative flex h-full w-[84%] max-w-[320px] flex-col rounded-r-[28px] border-r border-white/10 bg-[#0d0d11] pt-safe shadow-2xl">
        <div className="flex items-center justify-between px-5 pt-3 pb-2">
          <div>
            <h2 className="text-[17px] font-semibold">会话</h2>
            <p className="mt-0.5 text-[11.5px] text-zinc-500">
              共 {sessions.length} 个会话
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="press flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 active:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-4 pt-2 pb-3">
          <button
            type="button"
            onClick={onNew}
            className="brand-gradient press flex w-full items-center justify-center gap-1.5 rounded-2xl py-3 text-[14px] font-semibold text-zinc-950 shadow-[0_4px_16px_rgba(245,158,11,0.25)]"
          >
            <Plus size={17} strokeWidth={2.6} />
            新会话
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-safe">
          {sorted.length === 0 ? (
            <p className="px-2 py-6 text-center text-[13px] text-zinc-500">还没有会话</p>
          ) : (
            sorted.map((session) => {
              const active = session.id === activeId;
              return (
                <div
                  key={session.id}
                  className={`mb-1.5 flex items-center gap-1 rounded-2xl border pr-1 transition-colors ${
                    active
                      ? "border-amber-400/25 bg-amber-400/[0.08]"
                      : "border-transparent active:bg-white/[0.05]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(session.id)}
                    className="min-w-0 flex-1 px-3.5 py-3 text-left"
                  >
                    <p
                      className={`truncate text-[14px] ${
                        active ? "font-medium text-amber-100" : "text-zinc-200"
                      }`}
                    >
                      {session.title}
                    </p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      {formatDate(session.updatedAt)} · {session.messages.length} 条消息
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(session.id)}
                    aria-label={`删除 ${session.title}`}
                    className="press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-600 active:bg-white/10 active:text-red-400"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
