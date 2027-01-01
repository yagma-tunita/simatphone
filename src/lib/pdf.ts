import { Capacitor, registerPlugin } from "@capacitor/core";

interface PdfPlugin {
  write(options: {
    workspace: string;
    path: string;
    title?: string;
    blocks: PdfBlock[];
  }): Promise<{ path: string; bytes: number }>;
}

const Pdf = registerPlugin<PdfPlugin>("Pdf");

export type PdfBlock =
  | { type: "h1" | "h2" | "h3" | "p" | "bullet" | "number" | "code" | "gap"; text?: string }
  | { type: "table"; rows: string[][]; header?: boolean };

export function markdownToPdfBlocks(markdown: string): PdfBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: PdfBlock[] = [];
  let index = 0;
  let numberCounter = 0;

  const flushParagraph = (buffer: string[]) => {
    if (buffer.length > 0) {
      blocks.push({ type: "p", text: buffer.join(" ") });
      buffer.length = 0;
    }
  };

  const paragraph: string[] = [];
  let code: string[] = [];
  let inCode = false;

  const pushCode = () => {
    if (code.length > 0) {
      blocks.push({ type: "code", text: code.join("\n") });
      code = [];
    }
  };

  while (index < lines.length) {
    const line = lines[index];

    if (/^\s*```/.test(line)) {
      if (inCode) {
        pushCode();
        inCode = false;
      } else {
        flushParagraph(paragraph);
        inCode = true;
      }
      index += 1;
      continue;
    }
    if (inCode) {
      code.push(line);
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      flushParagraph(paragraph);
      const level = heading[1].length;
      blocks.push({ type: (["h1", "h2", "h3"] as const)[level - 1], text: heading[2].trim() });
      index += 1;
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[index + 1]) && lines[index + 1].includes("-")) {
      flushParagraph(paragraph);
      const header = splitRow(line);
      const rows: string[][] = [header];
      index += 2;
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        rows.push(splitRow(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", rows, header: true });
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      flushParagraph(paragraph);
      blocks.push({ type: "bullet", text: bullet[1] });
      index += 1;
      continue;
    }

    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (numbered) {
      flushParagraph(paragraph);
      numberCounter += 1;
      blocks.push({ type: "number", text: `${numberCounter}. ${numbered[1]}` });
      index += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flushParagraph(paragraph);
      blocks.push({ type: "gap" });
      index += 1;
      continue;
    }

    if (line.trim()) {
      paragraph.push(line.trim());
    } else {
      flushParagraph(paragraph);
      blocks.push({ type: "gap" });
    }
    index += 1;
  }

  flushParagraph(paragraph);
  pushCode();
  return blocks;
}

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export async function writePdfDocument(options: {
  workspace: string;
  path: string;
  title?: string;
  markdown: string;
}): Promise<{ path: string; bytes: number }> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("PDF 生成仅在 Android 应用中可用。");
  }
  const blocks = markdownToPdfBlocks(options.markdown);
  return Pdf.write({
    workspace: options.workspace,
    path: options.path,
    title: options.title,
    blocks,
  });
}

export async function writePdfBinary(
  workspace: string,
  path: string,
  title: string | undefined,
  markdown: string,
): Promise<{ path: string; bytes: number }> {
  if (Capacitor.isNativePlatform()) {
    return writePdfDocument({ workspace, path, title, markdown });
  }
  throw new Error("PDF 生成仅在 Android 应用中可用。");
}
