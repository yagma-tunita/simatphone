"use client";

import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const components = {
  p: ({ children }: ComponentPropsWithoutRef<"p">) => (
    <p className="my-2 leading-[1.75] first:mt-0 last:mb-0">{children}</p>
  ),
  h1: ({ children }: ComponentPropsWithoutRef<"h1">) => (
    <h1 className="mt-5 mb-2 text-[19px] font-semibold first:mt-0">{children}</h1>
  ),
  h2: ({ children }: ComponentPropsWithoutRef<"h2">) => (
    <h2 className="mt-4 mb-2 text-[17px] font-semibold first:mt-0">{children}</h2>
  ),
  h3: ({ children }: ComponentPropsWithoutRef<"h3">) => (
    <h3 className="mt-3 mb-1.5 text-[15.5px] font-semibold first:mt-0">{children}</h3>
  ),
  a: ({ children, href }: ComponentPropsWithoutRef<"a">) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="break-all text-amber-300 underline decoration-amber-300/40 underline-offset-2"
    >
      {children}
    </a>
  ),
  ul: ({ children }: ComponentPropsWithoutRef<"ul">) => (
    <ul className="my-2 list-disc space-y-1.5 pl-5 marker:text-amber-400/70">{children}</ul>
  ),
  ol: ({ children }: ComponentPropsWithoutRef<"ol">) => (
    <ol className="my-2 list-decimal space-y-1.5 pl-5 marker:text-amber-400/70">
      {children}
    </ol>
  ),
  li: ({ children }: ComponentPropsWithoutRef<"li">) => (
    <li className="leading-[1.7]">{children}</li>
  ),
  strong: ({ children }: ComponentPropsWithoutRef<"strong">) => (
    <strong className="font-semibold text-zinc-50">{children}</strong>
  ),
  blockquote: ({ children }: ComponentPropsWithoutRef<"blockquote">) => (
    <blockquote className="my-2.5 rounded-r-xl border-l-2 border-amber-400/60 bg-amber-400/[0.06] py-1.5 pl-3.5 text-zinc-300">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-4 border-white/10" />,
  table: ({ children }: ComponentPropsWithoutRef<"table">) => (
    <div className="my-3 overflow-x-auto rounded-xl border border-white/10">
      <table className="w-full border-collapse text-left text-[13px]">{children}</table>
    </div>
  ),
  th: ({ children }: ComponentPropsWithoutRef<"th">) => (
    <th className="border-b border-white/10 bg-white/[0.05] px-3 py-2 font-medium text-zinc-200">
      {children}
    </th>
  ),
  td: ({ children }: ComponentPropsWithoutRef<"td">) => (
    <td className="border-b border-white/5 px-3 py-2 align-top text-zinc-300">
      {children}
    </td>
  ),
  pre: ({ children }: ComponentPropsWithoutRef<"pre">) => (
    <div className="my-3 overflow-hidden rounded-2xl border border-white/10 bg-[#0d0d11]">
      <div className="flex items-center gap-1.5 border-b border-white/5 px-3.5 py-2">
        <span className="h-2 w-2 rounded-full bg-red-400/70" />
        <span className="h-2 w-2 rounded-full bg-amber-400/70" />
        <span className="h-2 w-2 rounded-full bg-emerald-400/70" />
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed">
        {children}
      </pre>
    </div>
  ),
  code: ({
    children,
    className,
  }: ComponentPropsWithoutRef<"code"> & { className?: string }) => {
    if (className && className.startsWith("language-")) {
      return <code className="font-mono">{children}</code>;
    }
    return (
      <code className="rounded-md border border-white/10 bg-white/[0.07] px-1.5 py-0.5 font-mono text-[0.85em] text-amber-200">
        {children}
      </code>
    );
  },
};

export default function Markdown({ content }: { content: string }) {
  return (
    <div className="text-[15px] break-words text-zinc-200">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  );
}
