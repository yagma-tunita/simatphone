"use client";

import { ArrowUp, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface ComposerProps {
  busy: boolean;
  disabled?: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export default function Composer({ busy, disabled, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 156)}px`;
  }, [text]);

  const submit = () => {
    const value = text.trim();
    if (!value || busy || disabled) return;
    setText("");
    onSend(value);
  };

  return (
    <div className="border-t border-white/5 bg-[#0b0b0e]/90 px-3 pt-2.5 backdrop-blur-xl pb-safe">
      <div className="mx-auto flex w-full max-w-2xl items-end gap-2 rounded-[26px] border border-white/10 bg-white/[0.045] p-1.5 pl-4 transition-colors focus-within:border-amber-400/50 focus-within:bg-white/[0.06]">
        <textarea
          ref={ref}
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            disabled ? "请先在设置中填写 API 密钥" : "给 simatphone 发消息…"
          }
          disabled={disabled}
          className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[16px] leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 disabled:opacity-60"
        />
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="停止"
            className="press flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/10 text-zinc-100"
          >
            <Square size={15} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            onClick={submit}
            disabled={disabled || !text.trim()}
            aria-label="发送"
            className="press brand-gradient flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-zinc-950 shadow-[0_4px_16px_rgba(245,158,11,0.35)] disabled:bg-none disabled:bg-white/5 disabled:text-zinc-600 disabled:shadow-none"
          >
            <ArrowUp size={18} strokeWidth={2.6} />
          </button>
        )}
      </div>
      <p className="pt-2 pb-1 text-center text-[10.5px] tracking-wide text-zinc-600">
        AI 生成内容仅供参考，请核对后使用
      </p>
    </div>
  );
}
