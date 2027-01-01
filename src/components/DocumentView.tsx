"use client";

import { ArrowLeft, FileQuestion, Loader2, Presentation } from "lucide-react";
import { useEffect, useState } from "react";
import {
  readDocxFile,
  readPptxFile,
  readXlsxFile,
  type SheetData,
  type SlideText,
} from "@/lib/documents";

interface DocumentViewProps {
  workspace: string;
  path: string;
  onClose: () => void;
}

type ViewState =
  | { kind: "docx"; html: string }
  | { kind: "xlsx"; sheets: SheetData[] }
  | { kind: "pptx"; slides: SlideText[] }
  | { kind: "unsupported" };

function documentKind(path: string): "docx" | "xlsx" | "pptx" | "pdf" | "unknown" {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "docx") return "docx";
  if (ext === "xlsx" || ext === "xls") return "xlsx";
  if (ext === "pptx") return "pptx";
  if (ext === "pdf") return "pdf";
  return "unknown";
}

function docxShell(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><style>
body{font-family:system-ui,-apple-system,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;padding:20px 18px;margin:0;color:#18181b;line-height:1.7;font-size:15px;word-wrap:break-word;background:#fff}
h1{font-size:22px;margin:18px 0 10px} h2{font-size:18px;margin:16px 0 8px} h3{font-size:16px;margin:14px 0 6px} h4,h5,h6{font-size:15px;margin:12px 0 6px}
p{margin:8px 0} ul,ol{margin:8px 0;padding-left:22px} li{margin:3px 0}
table{border-collapse:collapse;width:100%;margin:10px 0} td,th{border:1px solid #d4d4d8;padding:6px 8px;font-size:13px;text-align:left;vertical-align:top}
th{background:#f4f4f5} img{max-width:100%;height:auto} pre{overflow:auto;background:#f4f4f5;padding:8px;border-radius:8px;font-size:12.5px}
code{font-family:ui-monospace,Menlo,Consolas,monospace;background:#f4f4f5;padding:1px 4px;border-radius:4px}
blockquote{border-left:3px solid #d4d4d8;margin:8px 0;padding-left:10px;color:#52525b}
</style></head><body>${html}</body></html>`;
}

export default function DocumentView({ workspace, path, onClose }: DocumentViewProps) {
  const [state, setState] = useState<ViewState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeSheet, setActiveSheet] = useState(0);
  const kind = documentKind(path);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError("");
      setState(null);
      try {
        if (kind === "docx") {
          const content = await readDocxFile(workspace, path);
          if (cancelled) return;
          setState({ kind: "docx", html: docxShell(content.html) });
        } else if (kind === "xlsx") {
          const sheets = await readXlsxFile(workspace, path);
          if (cancelled) return;
          setActiveSheet(0);
          setState({ kind: "xlsx", sheets });
        } else if (kind === "pptx") {
          const slides = await readPptxFile(workspace, path);
          if (cancelled) return;
          setState({ kind: "pptx", slides });
        } else {
          if (cancelled) return;
          setState({ kind: "unsupported" });
        }
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [workspace, path, kind]);

  const kindLabel =
    kind === "docx"
      ? "Word 文档"
      : kind === "xlsx"
        ? "Excel 表格"
        : kind === "pptx"
          ? "PPT 演示"
          : "文档";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0b0b0e]">
      <header className="flex items-center gap-1.5 border-b border-white/5 bg-[#0b0b0e]/95 px-2.5 pt-safe pb-2 backdrop-blur-xl">
        <button
          type="button"
          onClick={onClose}
          aria-label="返回文件列表"
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl text-zinc-300 active:bg-white/10"
        >
          <ArrowLeft size={20} />
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold tracking-tight">{kindLabel}</p>
          <p className="truncate font-mono text-[11px] text-zinc-500">{path}</p>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 size={22} className="animate-spin text-amber-300" />
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 px-8 text-center">
            <div className="surface flex h-14 w-14 items-center justify-center rounded-2xl text-red-300">
              <FileQuestion size={24} />
            </div>
            <p className="text-[15px] font-medium text-red-300">无法打开文档</p>
            <p className="text-[12.5px] break-words whitespace-pre-wrap text-zinc-400">{error}</p>
          </div>
        ) : state?.kind === "docx" ? (
          <iframe
            title={path}
            srcDoc={state.html}
            sandbox=""
            className="h-full w-full border-0 bg-white"
          />
        ) : state?.kind === "xlsx" ? (
          <div className="flex h-full flex-col">
            {state.sheets.length > 1 && (
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-white/5 px-3 py-2">
                {state.sheets.map((sheet, index) => (
                  <button
                    key={`${sheet.name}-${index}`}
                    type="button"
                    onClick={() => setActiveSheet(index)}
                    className={`press shrink-0 rounded-xl px-3.5 py-2 text-[12.5px] font-medium ${
                      index === activeSheet
                        ? "bg-amber-400/15 text-amber-200"
                        : "surface text-zinc-400"
                    }`}
                  >
                    {sheet.name}
                  </button>
                ))}
              </div>
            )}
            <div className="flex-1 overflow-auto p-3">
              {state.sheets.length === 0 ? (
                <p className="p-4 text-center text-[13px] text-zinc-500">这个工作簿没有工作表</p>
              ) : (
                <div className="surface inline-block min-w-full overflow-hidden rounded-2xl">
                  <table className="border-collapse text-left font-mono text-[12px]">
                    <tbody>
                      {(state.sheets[activeSheet]?.rows ?? []).map((row, rowIndex) => (
                        <tr key={rowIndex} className="border-b border-white/5 last:border-0">
                          {row.map((cell, cellIndex) => {
                            const Tag = rowIndex === 0 ? "th" : "td";
                            return (
                              <Tag
                                key={cellIndex}
                                className={`max-w-56 border-r border-white/5 px-3 py-2 align-top break-words whitespace-pre-wrap last:border-r-0 ${
                                  rowIndex === 0
                                    ? "bg-white/[0.05] font-semibold text-zinc-100"
                                    : "text-zinc-300"
                                }`}
                              >
                                {cell}
                              </Tag>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : state?.kind === "pptx" ? (
          <div className="h-full overflow-y-auto px-3.5 py-4 pb-safe">
            {state.slides.length === 0 ? (
              <div className="flex flex-col items-center py-16 text-center">
                <div className="surface flex h-14 w-14 items-center justify-center rounded-2xl text-zinc-500">
                  <Presentation size={24} />
                </div>
                <p className="mt-4 text-[13px] text-zinc-500">没有找到幻灯片</p>
              </div>
            ) : (
              <div className="space-y-3">
                {state.slides.map((slide) => (
                  <div key={slide.index} className="surface rounded-2xl p-4">
                    <div className="mb-2.5 flex items-center gap-2">
                      <span className="brand-gradient rounded-lg px-2 py-0.5 text-[11px] font-bold text-zinc-950">
                        {slide.index}
                      </span>
                      <span className="text-[11.5px] tracking-wide text-zinc-500">
                        第 {slide.index} 页
                      </span>
                    </div>
                    <p className="text-[14px] leading-relaxed break-words whitespace-pre-wrap text-zinc-200">
                      {slide.text || "（无文字）"}
                    </p>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-4 px-1 text-center text-[11.5px] text-zinc-600">
              这里只显示文字内容，完整排版请用其他应用打开文件
            </p>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <div className="surface flex h-14 w-14 items-center justify-center rounded-2xl text-zinc-500">
              <FileQuestion size={24} />
            </div>
            <p className="text-[13px] leading-relaxed text-zinc-500">
              暂不支持预览这种文件类型
              <br />
              可以让助手把它转换成 .docx、.xlsx、.pptx、Markdown 或 HTML
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
