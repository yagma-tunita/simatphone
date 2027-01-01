import { AbortHandle, streamChatCompletion } from "./llm";
import { Settings } from "./types";

export interface TranslateOptions {
  source?: string;
  target: string;
}

const MAX_CHUNK = 1500;
const CONCURRENCY = 4;

function splitChunks(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n");
  const chunks: string[] = [];
  const paragraphs = clean.split(/\n+/);
  let current = "";
  for (const paragraph of paragraphs) {
    if ((current + "\n" + paragraph).length > MAX_CHUNK && current.trim()) {
      chunks.push(current.trimEnd());
      current = paragraph;
    } else {
      current = current ? `${current}\n${paragraph}` : paragraph;
    }
    while (current.length > MAX_CHUNK * 1.5) {
      const cut = current.slice(0, MAX_CHUNK);
      const boundary = Math.max(
        cut.lastIndexOf("。"),
        cut.lastIndexOf("."),
        cut.lastIndexOf("！"),
        cut.lastIndexOf("?"),
        cut.lastIndexOf("\n"),
      );
      const splitAt = boundary > MAX_CHUNK * 0.5 ? boundary + 1 : MAX_CHUNK;
      chunks.push(current.slice(0, splitAt));
      current = current.slice(splitAt);
    }
  }
  if (current.trim()) chunks.push(current.trimEnd());
  return chunks;
}

async function translateChunk(
  settings: Settings,
  chunk: string,
  index: number,
  total: number,
  sourceHint: string,
  abort: AbortHandle,
): Promise<string> {
  const system = [
    "你是一名资深专业翻译，服务于公文、报告、合同、技术文档等场景。",
    `任务：${sourceHint}。这是文档的第 ${index + 1}/${total} 段，请保持术语与上下文一致。`,
    "要求：忠实原文、语义准确、表达自然；完整保留 Markdown 结构（标题、列表、表格、引用、代码块），代码块内的内容不要翻译；不要添加任何解释、前言或备注，只输出译文本身。",
  ].join("\n");
  const result = await streamChatCompletion({
    settings,
    messages: [
      { role: "system", content: system },
      { role: "user", content: chunk },
    ],
    callbacks: {},
    abort,
    enableTools: false,
  });
  return result.content.trim();
}

export async function translateLongText(
  settings: Settings,
  text: string,
  options: TranslateOptions,
  abort: AbortHandle,
): Promise<string> {
  const source = options.source?.trim();
  const chunks = splitChunks(text);
  if (chunks.length === 0) return "";
  const total = chunks.length;
  const sourceHint = source ? `从${source}翻译成${options.target}` : `翻译成${options.target}`;
  const results: string[] = new Array(total);
  let next = 0;

  const worker = async () => {
    while (next < total) {
      const index = next;
      next += 1;
      if (abort.aborted) throw new Error("翻译已中止");
      let content = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          content = await translateChunk(settings, chunks[index], index, total, sourceHint, abort);
          break;
        } catch (error) {
          if (attempt === 1) throw error;
        }
      }
      results[index] = content;
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()),
  );
  return results.join("\n\n");
}
