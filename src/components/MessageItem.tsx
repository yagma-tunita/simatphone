"use client";

import { ChevronDown, Sparkles, Terminal } from "lucide-react";
import { describeToolCall } from "@/lib/agent";
import { ChatMessage } from "@/lib/types";
import Markdown from "./Markdown";

interface MessageItemProps {
  message: ChatMessage;
  toolResults: Map<string, ChatMessage>;
  streaming: boolean;
}

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function ToolCallCard({
  name,
  args,
  result,
}: {
  name: string;
  args: string;
  result?: ChatMessage;
}) {
  const label = describeToolCall({ name, arguments: args });
  const preview = prettyJson(args);
  const shortArgs = preview.replace(/\s+/g, " ").trim();
  const ok = result?.toolResult?.ok ?? true;

  return (
    <details className="group surface overflow-hidden rounded-2xl">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-zinc-300">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-400/10 text-amber-300">
          <Terminal size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{label}</span>
        {!result ? (
          <span className="shrink-0 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-300">
            运行中
          </span>
        ) : (
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] ${
              ok ? "bg-emerald-400/10 text-emerald-300" : "bg-red-400/10 text-red-300"
            }`}
          >
            {ok ? "成功" : "失败"}
          </span>
        )}
        <ChevronDown
          size={15}
          className="shrink-0 text-zinc-500 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="space-y-2.5 border-t border-white/5 px-3.5 py-3">
        <div>
          <p className="mb-1.5 text-[11px] font-medium tracking-wide text-zinc-500">参数</p>
          <pre className="max-h-40 overflow-auto rounded-xl bg-black/30 p-2.5 font-mono text-[11.5px] break-words whitespace-pre-wrap text-zinc-400">
            {shortArgs}
          </pre>
        </div>
        {result && (
          <div>
            <p className="mb-1.5 text-[11px] font-medium tracking-wide text-zinc-500">结果</p>
            <pre
              className={`max-h-64 overflow-auto rounded-xl bg-black/30 p-2.5 font-mono text-[11.5px] break-words whitespace-pre-wrap ${
                ok ? "text-zinc-300" : "text-red-300"
              }`}
            >
              {result.toolResult?.output ?? result.content}
            </pre>
          </div>
        )}
      </div>
    </details>
  );
}

export default function MessageItem({ message, toolResults, streaming }: MessageItemProps) {
  if (message.role === "user") {
    return (
      <div className="fade-up flex justify-end">
        <div className="max-w-[86%] rounded-3xl rounded-br-lg border border-amber-400/20 bg-gradient-to-br from-amber-400/20 to-orange-500/10 px-4 py-2.5 text-[15px] leading-relaxed break-words whitespace-pre-wrap text-amber-50 shadow-[0_4px_20px_rgba(0,0,0,0.25)]">
          {message.content}
        </div>
      </div>
    );
  }

  if (message.role !== "assistant") return null;

  const hasToolCalls = Boolean(message.toolCalls?.length);
  const hasContent = Boolean(message.content.trim());
  const waiting = streaming && !hasContent && !hasToolCalls;

  return (
    <div className="fade-up flex gap-3">
      <div className="brand-gradient mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[10px] text-zinc-950 shadow-[0_2px_10px_rgba(245,158,11,0.3)]">
        <Sparkles size={14} strokeWidth={2.4} />
      </div>
      <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
        {message.reasoning ? (
          <details className="surface rounded-2xl">
            <summary className="cursor-pointer list-none px-3.5 py-2.5 text-[12px] text-zinc-400">
              思考过程
            </summary>
            <div className="max-h-56 overflow-auto border-t border-white/5 px-3.5 py-3 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap text-zinc-500">
              {message.reasoning}
            </div>
          </details>
        ) : null}

        {hasContent && <Markdown content={message.content} />}

        {hasToolCalls && (
          <div className="space-y-2">
            {message.toolCalls?.map((call) => (
              <ToolCallCard
                key={call.id}
                name={call.name}
                args={call.arguments}
                result={toolResults.get(call.id)}
              />
            ))}
          </div>
        )}

        {waiting && (
          <div className="flex items-center gap-1.5 py-1.5">
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-amber-400" />
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-amber-400" />
            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-amber-400" />
          </div>
        )}

        {streaming && hasContent && !message.error && (
          <span className="inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-amber-400 align-middle" />
        )}

        {message.error && (
          <div className="rounded-2xl border border-red-400/20 bg-red-500/10 px-3.5 py-2.5 text-[12.5px] break-words whitespace-pre-wrap text-red-300">
            {message.error}
          </div>
        )}
      </div>
    </div>
  );
}
