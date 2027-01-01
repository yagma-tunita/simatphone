import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  PageNumber,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import JSZip from "jszip";
import mammoth from "mammoth";
import PptxGenJS from "pptxgenjs";
import * as XLSX from "xlsx";
import { readWorkspaceBinary, writeWorkspaceBinary } from "./files";

const MAX_TEXT_OUTPUT = 40000;

function truncateText(text: string): string {
  if (text.length <= MAX_TEXT_OUTPUT) return text;
  return `${text.slice(0, MAX_TEXT_OUTPUT)}\n[truncated: output is longer than the tool limit]`;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

function parseInline(text: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) runs.push({ text: text.slice(last, match.index) });
    const token = match[0];
    if (token.startsWith("**")) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if (token.startsWith("`")) {
      runs.push({ text: token.slice(1, -1), code: true });
    } else {
      runs.push({ text: token.slice(1, -1), italic: true });
    }
    last = match.index + token.length;
  }
  if (last < text.length) runs.push({ text: text.slice(last) });
  if (runs.length === 0) runs.push({ text: "" });
  return runs;
}

function toRuns(text: string): TextRun[] {
  return parseInline(text).map(
    (run) =>
      new TextRun({
        text: run.text,
        bold: run.bold,
        italics: run.italic,
        font: run.code ? "Courier New" : undefined,
      }),
  );
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.includes("-");
}

function markdownToDocxChildren(markdown: string): Array<Paragraph | Table> {
  const children: Array<Paragraph | Table> = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  let codeLines: string[] = [];

  const flushCode = () => {
    for (const codeLine of codeLines) {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: codeLine || " ", font: "Courier New", size: 20 })],
        }),
      );
    }
    codeLines = [];
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];

    if (/^\s*```/.test(line)) {
      if (inCode) {
        flushCode();
        inCode = false;
      } else {
        inCode = true;
      }
      index += 1;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      const headings = [
        HeadingLevel.HEADING_1,
        HeadingLevel.HEADING_2,
        HeadingLevel.HEADING_3,
        HeadingLevel.HEADING_4,
        HeadingLevel.HEADING_5,
        HeadingLevel.HEADING_6,
      ];
      children.push(
        new Paragraph({ heading: headings[level - 1], children: toRuns(text) }),
      );
      index += 1;
      continue;
    }

    if (/^\s*\|.*\|\s*$/.test(line) && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const header = splitTableRow(line);
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      const columnCount = Math.max(header.length, ...rows.map((row) => row.length));
      const cell = (text: string, bold: boolean) =>
        new TableCell({
          width: { size: Math.floor(100 / columnCount), type: WidthType.PERCENTAGE },
          children: [new Paragraph({ children: toRuns(bold ? `**${text}**` : text) })],
        });
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: [
            new TableRow({
              tableHeader: true,
              children: header.map((text) => cell(text, true)),
            }),
            ...rows.map(
              (row) =>
                new TableRow({
                  children: row.map((text) => cell(text, false)),
                }),
            ),
          ],
        }),
      );
      children.push(new Paragraph({ text: "" }));
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    if (bullet) {
      children.push(new Paragraph({ bullet: { level: 0 }, children: toRuns(bullet[1]) }));
      index += 1;
      continue;
    }

    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (numbered) {
      children.push(
        new Paragraph({
          numbering: { reference: "numbered-list", level: 0 },
          children: toRuns(numbered[1]),
        }),
      );
      index += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      children.push(new Paragraph({ text: "" }));
      index += 1;
      continue;
    }

    if (line.trim()) {
      children.push(new Paragraph({ children: toRuns(line.trim()) }));
    } else {
      children.push(new Paragraph({ text: "" }));
    }
    index += 1;
  }

  if (inCode) flushCode();
  return children;
}

export interface DocxOptions {
  author?: string;
  date?: string;
  subtitle?: string;
  includeToc?: boolean;
  footerText?: string;
}

function extractHeadings(markdown: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let inCode = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    const match = line.match(/^(#{1,3})\s+(.*)$/);
    if (match) {
      headings.push({ level: match[1].length, text: match[2].trim() });
    }
  }
  return headings;
}

function pageFooter(text: string): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [
          new TextRun({ text: `${text}  ·  第 `, size: 18, color: "666666" }),
          new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "666666" }),
          new TextRun({ text: " 页", size: 18, color: "666666" }),
        ],
      }),
    ],
  });
}

function titlePage(title: string, subtitle: string, author: string, date: string): Paragraph[] {
  const lines: Paragraph[] = [
    new Paragraph({ text: "" }),
    new Paragraph({ text: "" }),
    new Paragraph({ text: "" }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 200, after: 200 },
      children: [
        new TextRun({ text: title, bold: true, size: 44, font: { ascii: "SimHei", eastAsia: "黑体" } }),
      ],
    }),
  ];
  if (subtitle) {
    lines.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [new TextRun({ text: subtitle, size: 24, color: "595959", font: { ascii: "SimHei", eastAsia: "黑体" } })],
      }),
    );
  }
  lines.push(new Paragraph({ text: "" }));
  if (author) {
    lines.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: author, size: 24, color: "262626" })],
      }),
    );
  }
  if (date) {
    lines.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: date, size: 22, color: "595959" })],
      }),
    );
  }
  lines.push(
    new Paragraph({
      children: [new TextRun({ text: "", break: 1 })],
      pageBreakBefore: false,
    }),
  );
  return lines;
}

export async function markdownToDocxBytes(
  markdown: string,
  title?: string,
  options?: DocxOptions,
): Promise<Uint8Array> {
  const opts = options ?? {};
  const children: Array<Paragraph | Table> = [];

  if (title && title.trim()) {
    children.push(
      ...titlePage(
        title.trim(),
        opts.subtitle ?? "",
        opts.author ?? "",
        opts.date ?? "",
      ),
    );
    if (opts.includeToc) {
      const headings = extractHeadings(markdown);
      const tocParagraphs: Paragraph[] = [
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          children: [new TextRun({ text: "目录", font: { ascii: "SimHei", eastAsia: "黑体" } })],
        }),
      ];
      for (const heading of headings) {
        tocParagraphs.push(
          new Paragraph({
            indent: heading.level > 1 ? { left: (heading.level - 1) * 480 } : undefined,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: `${heading.level === 1 ? "" : "· "}${heading.text}`,
                size: heading.level === 1 ? 23 : 21,
                bold: heading.level === 1,
                color: "262626",
              }),
            ],
          }),
        );
      }
      if (headings.length === 0) {
        tocParagraphs.push(new Paragraph({ text: "" }));
      }
      children.push(...tocParagraphs, new Paragraph({ pageBreakBefore: true, text: "" }));
    }
  }

  children.push(...markdownToDocxChildren(markdown));

  const document = new Document({
    styles: {
      default: {
        document: {
          run: { font: { ascii: "Times New Roman", eastAsia: "宋体" }, size: 24, color: "000000" },
        },
        heading1: {
          run: { size: 32, bold: true, color: "1F2937", font: { ascii: "SimHei", eastAsia: "黑体" } },
          paragraph: { spacing: { before: 240, after: 120 } },
        },
        heading2: {
          run: { size: 27, bold: true, color: "1F2937", font: { ascii: "SimHei", eastAsia: "黑体" } },
          paragraph: { spacing: { before: 200, after: 80 } },
        },
        heading3: {
          run: { size: 24, bold: true, color: "374151", font: { ascii: "SimHei", eastAsia: "黑体" } },
          paragraph: { spacing: { before: 160, after: 60 } },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "numbered-list",
          levels: [
            {
              level: 0,
              format: "decimal",
              text: "%1.",
              alignment: AlignmentType.START,
            },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 },
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        footers: { default: pageFooter(opts.footerText ?? (title ?? "文档")) },
        children,
      },
    ],
  });
  const blob = await Packer.toBlob(document);
  return new Uint8Array(await blob.arrayBuffer());
}

export interface DiffSegment {
  type: "same" | "add" | "del" | "mod";
  text: string;
  newText?: string;
}

export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
}

function bigrams(s: string): Set<string> {
  const set = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}

function similarity(a: string, b: string): number {
  const A = bigrams(a);
  const B = bigrams(b);
  if (A.size === 0 || B.size === 0) return 0;
  let intersection = 0;
  for (const token of A) if (B.has(token)) intersection += 1;
  return (2 * intersection) / (A.size + B.size);
}

export function diffParagraphs(a: string[], b: string[]): DiffSegment[] {
  const used = new Array<boolean>(a.length).fill(false);
  const pairs: Array<[number, number]> = [];
  for (let j = 0; j < b.length; j++) {
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < a.length; i++) {
      if (used[i]) continue;
      const score = similarity(a[i], b[j]);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best >= 0 && bestScore >= 0.45) {
      used[best] = true;
      pairs.push([best, j]);
    }
  }

  const matchedJ = new Set(pairs.map(([, j]) => j));
  const result: DiffSegment[] = [];
  const matchedA = new Map(pairs.map(([i, j]) => [i, j]));

  for (let i = 0; i < a.length; i++) {
    const j = matchedA.get(i);
    if (j === undefined) {
      result.push({ type: "del", text: a[i] });
    } else if (a[i] === b[j]) {
      result.push({ type: "same", text: a[i] });
    } else {
      result.push({ type: "mod", text: a[i], newText: b[j] });
    }
  }
  for (let j = 0; j < b.length; j++) {
    if (!matchedJ.has(j)) result.push({ type: "add", text: b[j] });
  }
  return result;
}

export function diffToMarkdown(segments: DiffSegment[]): string {
  const additions: string[] = [];
  const deletions: string[] = [];
  const modifications: string[] = [];
  for (const segment of segments) {
    if (segment.type === "add") additions.push(`- ${segment.text}`);
    else if (segment.type === "del") deletions.push(`- ${segment.text}`);
    else if (segment.type === "mod") {
      modifications.push(`- 原文：${segment.text}\n- 新文：${segment.newText ?? ""}`);
    }
  }
  const parts: string[] = [];
  if (additions.length) parts.push(`### 新增内容\n${additions.join("\n")}`);
  if (deletions.length) parts.push(`### 删除内容\n${deletions.join("\n")}`);
  if (modifications.length) parts.push(`### 修改内容\n${modifications.join("\n\n")}`);
  if (parts.length === 0) return "两份文档内容完全一致。";
  return parts.join("\n\n");
}

export async function diffToDocxBytes(
  segments: DiffSegment[],
  title: string,
): Promise<Uint8Array> {
  const rows: TableRow[] = [];
  for (const segment of segments) {
    if (segment.type === "same") continue;
    if (segment.type === "mod") {
      rows.push(
        diffRow("修改", "原文", segment.text, "DC2626", true),
        diffRow("", "新文", segment.newText ?? "", "1F9D55", false),
      );
    } else if (segment.type === "add") {
      rows.push(diffRow("新增", "内容", segment.text, "1F9D55", false));
    } else {
      rows.push(diffRow("删除", "内容", segment.text, "DC2626", true));
    }
  }

  const document = new Document({
    styles: {
      default: { document: { run: { font: { ascii: "Times New Roman", eastAsia: "宋体" }, size: 21 } } },
    },
    sections: [
      {
        properties: {
          page: { size: { width: 11906, height: 16838 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } },
        },
        footers: { default: pageFooter("对比报告") },
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: title, bold: true, size: 36, font: { ascii: "SimHei", eastAsia: "黑体" } })],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 240 },
            children: [new TextRun({ text: new Date().toISOString().slice(0, 10), size: 21, color: "595959" })],
          }),
          ...(rows.length
            ? [
                new Table({
                  width: { size: 100, type: WidthType.PERCENTAGE },
                  borders: {
                    top: { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" },
                    left: { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" },
                    right: { style: BorderStyle.SINGLE, size: 4, color: "D1D5DB" },
                    insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "E5E7EB" },
                    insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "E5E7EB" },
                  },
                  rows,
                }),
              ]
            : [new Paragraph({ children: [new TextRun({ text: "两份文档内容完全一致。", size: 24 })] })]),
        ],
      },
    ],
  });
  const blob = await Packer.toBlob(document);
  return new Uint8Array(await blob.arrayBuffer());
}

function diffRow(
  label: string,
  subLabel: string,
  text: string,
  color: string,
  strike: boolean,
): TableRow {
  return new TableRow({
    children: [
      new TableCell({
        width: { size: 12, type: WidthType.PERCENTAGE },
        children: [
          new Paragraph({
            children: [
              new TextRun({ text: label, bold: true, color, size: 20 }),
              new TextRun({ text: subLabel ? `\n${subLabel}` : "", color: "9CA3AF", size: 16 }),
            ],
          }),
        ],
      }),
      new TableCell({
        width: { size: 88, type: WidthType.PERCENTAGE },
        children: [
          new Paragraph({
            children: [
              new TextRun({
                text,
                color,
                size: 21,
                strike,
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

export interface DocxContent {
  html: string;
  text: string;
}

export async function docxBytesToContent(bytes: Uint8Array): Promise<DocxContent> {
  const arrayBuffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const input = { arrayBuffer, buffer: bytes } as unknown as { arrayBuffer: ArrayBuffer };
  const [htmlResult, textResult] = await Promise.all([
    mammoth.convertToHtml(input),
    mammoth.extractRawText(input),
  ]);
  return { html: htmlResult.value, text: textResult.value };
}

export interface SheetData {
  name: string;
  rows: string[][];
}

export function xlsxBytesToSheets(bytes: Uint8Array): SheetData[] {
  const workbook = XLSX.read(bytes, { type: "array" });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
    });
    return {
      name,
      rows: rows.map((row) =>
        (Array.isArray(row) ? row : [row]).map((cell) =>
          cell === null || cell === undefined ? "" : String(cell),
        ),
      ),
    };
  });
}

export function sheetsToXlsxBytes(sheets: SheetData[]): Uint8Array {
  const workbook = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const worksheet = XLSX.utils.aoa_to_sheet(sheet.rows);
    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      (sheet.name || "Sheet").slice(0, 31),
    );
  }
  const output = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
  return new Uint8Array(output as ArrayBuffer);
}

export interface SlideData {
  title: string;
  bullets?: string[];
  notes?: string;
}

export async function slidesToPptxBytes(slides: SlideData[]): Promise<Uint8Array> {
  const presentation = new PptxGenJS();
  presentation.layout = "LAYOUT_WIDE";
  for (const slide of slides) {
    const page = presentation.addSlide();
    page.addText(slide.title || "Untitled", {
      x: 0.5,
      y: 0.35,
      w: 12.2,
      h: 0.9,
      fontSize: 30,
      bold: true,
      color: "1F2937",
    });
    const bullets = (slide.bullets ?? []).filter((line) => line.trim());
    if (bullets.length > 0) {
      page.addText(
        bullets.map((line) => ({ text: line, options: { bullet: true } })),
        {
          x: 0.7,
          y: 1.45,
          w: 11.9,
          h: 5,
          fontSize: 18,
          color: "374151",
          valign: "top",
        },
      );
    }
    if (slide.notes && slide.notes.trim()) {
      page.addNotes(slide.notes.trim());
    }
  }
  const output = await presentation.write({ outputType: "arraybuffer" });
  return new Uint8Array(output as ArrayBuffer);
}

export interface SlideText {
  index: number;
  text: string;
}

export async function pptxBytesToSlides(bytes: Uint8Array): Promise<SlideText[]> {
  const zip = await JSZip.loadAsync(bytes);
  const slideFiles = Object.keys(zip.files)
    .map((name) => {
      const match = name.match(/^ppt\/slides\/slide(\d+)\.xml$/);
      return match ? { name, index: Number(match[1]) } : null;
    })
    .filter((entry): entry is { name: string; index: number } => entry !== null)
    .sort((a, b) => a.index - b.index);

  const slides: SlideText[] = [];
  for (const entry of slideFiles) {
    const xml = await zip.files[entry.name].async("string");
    const texts: string[] = [];
    for (const match of xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)) {
      texts.push(decodeXmlEntities(match[1]));
    }
    slides.push({ index: entry.index, text: texts.join("\n") });
  }
  return slides;
}

export async function readDocxFile(
  workspace: string,
  path: string,
): Promise<DocxContent> {
  const bytes = await readWorkspaceBinary(workspace, path);
  return docxBytesToContent(bytes);
}

export async function writeDocxFile(
  workspace: string,
  path: string,
  markdown: string,
  title?: string,
): Promise<{ path: string; bytes: number }> {
  const bytes = await markdownToDocxBytes(markdown, title);
  return writeWorkspaceBinary(workspace, path, bytes);
}

export async function readXlsxFile(
  workspace: string,
  path: string,
): Promise<SheetData[]> {
  const bytes = await readWorkspaceBinary(workspace, path);
  return xlsxBytesToSheets(bytes);
}

export async function writeXlsxFile(
  workspace: string,
  path: string,
  sheets: SheetData[],
): Promise<{ path: string; bytes: number }> {
  const bytes = sheetsToXlsxBytes(sheets);
  return writeWorkspaceBinary(workspace, path, bytes);
}

export async function readPptxFile(
  workspace: string,
  path: string,
): Promise<SlideText[]> {
  const bytes = await readWorkspaceBinary(workspace, path);
  return pptxBytesToSlides(bytes);
}

export async function writePptxFile(
  workspace: string,
  path: string,
  slides: SlideData[],
): Promise<{ path: string; bytes: number }> {
  const bytes = await slidesToPptxBytes(slides);
  return writeWorkspaceBinary(workspace, path, bytes);
}

export function limitTextOutput(text: string): string {
  return truncateText(text);
}

export function parseJsonArg<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
