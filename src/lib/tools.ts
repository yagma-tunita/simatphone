import {
  diffParagraphs,
  diffToDocxBytes,
  diffToMarkdown,
  limitTextOutput,
  markdownToDocxBytes,
  splitParagraphs,
  readDocxFile,
  readPptxFile,
  readXlsxFile,
  writeDocxFile,
  writePptxFile,
  writeXlsxFile,
  type SheetData,
  type SlideData,
} from "./documents";
import type { AbortHandle } from "./llm";
import { writePdfDocument } from "./pdf";
import {
  deleteExternalPath,
  listExternalDir,
  readExternalText,
  writeExternalText,
} from "./storage-fs";
import { translateLongText } from "./translate";
import {
  base64ToBytes,
  deleteWorkspacePath,
  editWorkspaceFile,
  listWorkspace,
  readWorkspaceFile,
  renameWorkspacePath,
  searchWorkspace,
  writeWorkspaceBinary,
  writeWorkspaceFile,
} from "./files";
import { httpGetText, httpRequestText } from "./native-http";
import { runCommand } from "./node-runtime";
import type { Settings } from "./types";
import { formatSearchResults, webSearch } from "./web-search";
import {
  markPhoneControlUsed,
  phoneClickText,
  phoneDumpScreen,
  phoneInputText,
  phoneKey,
  phoneListApps,
  phoneOpenApp,
  phoneScreenshotBase64,
  phoneSwipe,
  phoneTap,
} from "./phone-control";

const MAX_WEB_CHARS = 8000;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field);
  rows.push(row);
  return rows.filter((r) => r.some((cell) => cell !== ""));
}

function toCsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? "");
          return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
        })
        .join(","),
    )
    .join("\n");
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export interface OpenAiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export const TOOL_DEFINITIONS: OpenAiToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List files and folders inside the on-device workspace. Paths are relative to the workspace root.",
      parameters: {
        type: "object",
        properties: {
          path: {
            type: "string",
            description: "Relative folder path. Use '.' or omit for the workspace root.",
          },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read a UTF-8 text file from the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Create a file or overwrite it completely with the given UTF-8 content. Parent folders are created automatically.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          content: { type: "string", description: "Full file content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Replace an exact text fragment in a workspace file. Fails if old_string is missing or ambiguous.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative file path." },
          old_string: { type: "string", description: "Exact text to find." },
          new_string: { type: "string", description: "Replacement text." },
          replace_all: {
            type: "boolean",
            description: "Replace every occurrence instead of requiring a unique match.",
          },
        },
        required: ["path", "old_string", "new_string"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_path",
      description: "Delete a file or folder from the workspace.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path to delete." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description:
        "Search text files in the workspace for a case-insensitive substring. Returns matching path, line number and line text.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Text to look for." },
          path: {
            type: "string",
            description: "Optional relative folder to limit the search. Omit for the whole workspace.",
          },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "rename_path",
      description: "Rename or move a file or folder inside the workspace.",
      parameters: {
        type: "object",
        properties: {
          from: { type: "string", description: "Current relative path." },
          to: { type: "string", description: "New relative path." },
        },
        required: ["from", "to"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_docx",
      description:
        "Read a .docx Word document from the workspace and return its plain text, one paragraph per line.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .docx path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_docx",
      description:
        "Create or overwrite a .docx Word document from Markdown. Supports headings, paragraphs, bold, italic, inline code, bullet and numbered lists, fenced code blocks and pipe tables. Overwriting replaces the whole file, so to edit a document: call read_docx, update the text, then call write_docx with the full new Markdown.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .docx path." },
          markdown: { type: "string", description: "Document content as Markdown." },
          title: { type: "string", description: "Optional document title." },
        },
        required: ["path", "markdown"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_xlsx",
      description:
        "Read a .xlsx spreadsheet from the workspace. Returns JSON: {\"sheets\":[{\"name\":\"Sheet1\",\"rows\":[[\"A1\",\"B1\"],...]}]}.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .xlsx path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_xlsx",
      description:
        "Create or overwrite a .xlsx spreadsheet. Pass every sheet and every row in order. Cell values are strings or numbers. Overwriting replaces the whole file, so to edit: read_xlsx, change the rows, then write_xlsx with all sheets.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .xlsx path." },
          sheets: {
            type: "array",
            description: "Sheets to write, in order.",
            items: {
              type: "object",
              properties: {
                name: { type: "string", description: "Sheet name." },
                rows: {
                  type: "array",
                  description: "Rows of cells; each row is an array of values.",
                  items: {
                    type: "array",
                    items: { type: "string" },
                  },
                },
              },
              required: ["name", "rows"],
            },
          },
        },
        required: ["path", "sheets"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_pptx",
      description:
        "Read a .pptx presentation from the workspace. Returns JSON: {\"slides\":[{\"index\":1,\"text\":\"...\"}]} with the text of each slide.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .pptx path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_pptx",
      description:
        "Create or overwrite a .pptx presentation. Each slide has a title and optional bullet points. Overwriting replaces the whole file, so to edit: read_pptx, update the slides, then write_pptx with all slides.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .pptx path." },
          slides: {
            type: "array",
            description: "Slides in order.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Slide title." },
                bullets: {
                  type: "array",
                  items: { type: "string" },
                  description: "Bullet points.",
                },
                notes: { type: "string", description: "Optional speaker notes." },
              },
              required: ["title"],
            },
          },
        },
        required: ["path", "slides"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description:
        "Run a non-interactive command on the phone via /system/bin/sh (Android toybox utilities such as ls, cat, cp, mv, rm, mkdir, grep, sed, awk, find, head, tail, sort, wc, uname) or run a JavaScript file with `node path/to/file.js [args]` using the bundled Node.js runtime. No npm, python, git or compilers. Working directory defaults to the workspace root. Returns exit code, stdout and stderr.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Command line to run, e.g. \"ls -la\" or \"node app.js\"." },
          cwd: {
            type: "string",
            description: "Optional working directory relative to the workspace root.",
          },
          timeout_ms: {
            type: "number",
            description: "Optional timeout in milliseconds (default 30000, max 120000).",
          },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "phone_control",
      description:
        "Control the Android phone through the accessibility service. Actions: screen (dump visible UI with text, controls and center coordinates in screen pixels), tap (x,y), swipe (x1,y1,x2,y2,duration_ms), click_text (click the UI element containing text), input_text (type into the focused/first input field), key (back/home/recents/notifications), open_app (launch an app by label or package), list_apps (installed apps), screenshot (save a PNG to the workspace). Always call screen first to see what is on screen, act, then call screen again to verify.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: [
              "screen",
              "tap",
              "swipe",
              "click_text",
              "input_text",
              "key",
              "open_app",
              "list_apps",
              "screenshot",
            ],
          },
          x: { type: "number", description: "tap: x coordinate in screen pixels." },
          y: { type: "number", description: "tap: y coordinate in screen pixels." },
          x2: { type: "number", description: "swipe: end x." },
          y2: { type: "number", description: "swipe: end y." },
          duration_ms: { type: "number", description: "swipe: duration in ms (default 300)." },
          text: { type: "string", description: "click_text / input_text: text to use." },
          key: {
            type: "string",
            enum: ["back", "home", "recents", "notifications"],
            description: "key action name.",
          },
          app: { type: "string", description: "open_app: app label or package name." },
        },
        required: ["action"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the web (Bing, falling back to DuckDuckGo) and return numbered results with title, URL and snippet. Use fetch_url afterwards to read the most relevant pages.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keywords." },
          limit: { type: "number", description: "Number of results (1-10, default 6)." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "update_plan",
      description:
        "Create or update the task plan for multi-step work. Call it at the start of any non-trivial task and again whenever a step completes or the plan changes.",
      parameters: {
        type: "object",
        properties: {
          steps: {
            type: "array",
            description: "Ordered list of steps.",
            items: {
              type: "object",
              properties: {
                title: { type: "string", description: "Short step description." },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "done"],
                  description: "Current status of the step.",
                },
              },
              required: ["title"],
            },
          },
        },
        required: ["steps"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "glob_files",
      description:
        "Find workspace files by glob pattern, e.g. \"**/*.js\" or \"docs/*.md\". Supports * (within a path segment), ** (any depth) and ?.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Glob pattern relative to the workspace root." },
          path: { type: "string", description: "Optional relative folder to search in." },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "task",
      description:
        "Launch a sub-agent with a fresh context to research, explore or analyze something and return a concise report. Use it for open-ended research or multi-step investigation (web research, reading many files) so the main conversation stays clean. The prompt must be self-contained because the sub-agent cannot see this conversation.",
      parameters: {
        type: "object",
        properties: {
          description: { type: "string", description: "Short label for the sub-task." },
          prompt: {
            type: "string",
            description:
              "Complete, self-contained instructions for the sub-agent, including what to investigate and exactly what to return.",
          },
        },
        required: ["description", "prompt"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "translate_text",
      description:
        "Professionally translate the given text into the target language (e.g. 中文, English, 日本語). Handles very long text by translating in chunks while keeping terminology consistent and preserving Markdown structure (headings, lists, tables, code blocks). Returns only the translation.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "The text to translate." },
          target: { type: "string", description: "Target language, e.g. 中文 or English." },
          source: { type: "string", description: "Optional source language hint." },
        },
        required: ["text", "target"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "translate_document",
      description:
        "Translate a whole document (.docx, .md or .txt) into the target language and save the result as a new .docx with proper formatting. Long documents are translated in chunks. Returns the output path and a preview.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path of the source document." },
          target: { type: "string", description: "Target language, e.g. 中文 or English." },
          source: { type: "string", description: "Optional source language hint." },
          output: { type: "string", description: "Optional output .docx path (default: <name>.<target>.docx)." },
        },
        required: ["path", "target"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "compare_documents",
      description:
        "Compare two documents (.docx, .md or .txt) paragraph by paragraph and produce a difference report: returns a Markdown summary of additions/deletions/modifications and saves a formatted .docx comparison report.",
      parameters: {
        type: "object",
        properties: {
          path_a: { type: "string", description: "First (original) document path." },
          path_b: { type: "string", description: "Second (new) document path." },
          output: { type: "string", description: "Optional output .docx path (default: compare-report.docx)." },
        },
        required: ["path_a", "path_b"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_report",
      description:
        "Create a polished, submission-ready formal report (.docx) with a title page, table of contents, numbered sections, and page numbers. Provide sections (heading + body text), an optional summary and conclusion.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Output .docx path." },
          title: { type: "string", description: "Report title." },
          subtitle: { type: "string", description: "Optional subtitle." },
          author: { type: "string", description: "Optional author name." },
          date: { type: "string", description: "Optional date (default: today)." },
          sections: {
            type: "array",
            description: "Report sections in order.",
            items: {
              type: "object",
              properties: {
                heading: { type: "string", description: "Section heading." },
                body: { type: "string", description: "Section body text (Markdown)." },
              },
              required: ["heading", "body"],
            },
          },
          summary: { type: "string", description: "Optional executive summary." },
          conclusion: { type: "string", description: "Optional conclusions and recommendations." },
        },
        required: ["path", "title", "sections"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_pdf",
      description:
        "Create a PDF document (with proper Chinese font rendering via the device's system fonts) from Markdown: headings, paragraphs, bullet/numbered lists, code blocks, tables, page numbers. Good for deliverables that must be shared as PDF.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Output .pdf path (e.g. report.pdf)." },
          title: { type: "string", description: "Optional document title shown at the top." },
          markdown: { type: "string", description: "Document content as Markdown." },
        },
        required: ["path", "markdown"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_external_dir",
      description:
        "List a folder anywhere under /storage/emulated/0 (e.g. /storage/emulated/0/Documents, /storage/emulated/0/Download). Requires the user to grant All files access in Settings.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute folder path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_external_file",
      description:
        "Read a text file anywhere under /storage/emulated/0 as UTF-8 text. Requires All files access. Large files are truncated.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute file path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_external_file",
      description:
        "Write UTF-8 text to a file anywhere under /storage/emulated/0 (creates parent folders). Requires All files access.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute file path." },
          content: { type: "string", description: "File content." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "delete_external_path",
      description:
        "Delete a file or folder anywhere under /storage/emulated/0. Requires All files access.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Absolute path to delete." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_csv",
      description:
        "Read a .csv file from the workspace and parse it into rows (the first row is usually the header). Returns JSON {\"rows\":[[...],...]}.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .csv path." },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_csv",
      description:
        "Create or overwrite a .csv file from rows of values. Values containing commas, quotes or newlines are quoted automatically.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative .csv path." },
          rows: {
            type: "array",
            description: "Rows; each row is an array of cell values.",
            items: { type: "array", items: { type: "string" } },
          },
        },
        required: ["path", "rows"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_memory",
      description:
        "Persist an important fact, preference or decision into long-term memory (workspace memory.md). The assistant re-reads memory on every new session, so use it to remember user preferences, project conventions and key decisions.",
      parameters: {
        type: "object",
        properties: {
          content: { type: "string", description: "What to remember (Markdown)." },
        },
        required: ["content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_memory",
      description: "Read the long-term memory (workspace memory.md).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "http_request",
      description:
        "Make an arbitrary HTTP request (GET, POST, PUT, DELETE...) and return the status code and response body (truncated). Useful for calling APIs and webhooks.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Absolute http(s) URL." },
          method: { type: "string", description: "HTTP method (default GET)." },
          headers: { type: "object", description: "Optional request headers." },
          body: { type: "string", description: "Optional request body (JSON string for POST/PUT)." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "fetch_url",
      description:
        "Fetch a public http(s) URL over the network and return readable text (HTML is converted to plain text). Useful for looking up documentation or APIs. Output is truncated.",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Absolute http or https URL." },
        },
        required: ["url"],
      },
    },
  },
];

export interface ToolExecution {
  ok: boolean;
  output: string;
}

export interface ToolContext {
  settings?: Settings;
  abort?: AbortHandle;
  runSubAgent?: (prompt: string, description: string) => Promise<string>;
}

const NOOP_ABORT: AbortHandle = { aborted: false, abort: () => {} };

async function readTextDocument(
  workspace: string,
  path: string,
): Promise<{ text: string; isDocx: boolean }> {
  if (/\.docx$/i.test(path)) {
    const content = await readDocxFile(workspace, path);
    return { text: content.text, isDocx: true };
  }
  const file = await readWorkspaceFile(workspace, path);
  return { text: file.content, isDocx: false };
}

function globToRegex(pattern: string): RegExp {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        out += ".*";
        i += 1;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if ("\\^$.|+()[]{}".includes(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  return new RegExp("^" + out + "$", "i");
}

export async function executeTool(
  workspace: string,
  name: string,
  rawArgs: string,
  ctx?: ToolContext,
): Promise<ToolExecution> {
  let args: Record<string, unknown>;
  try {
    args = rawArgs.trim() ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch {
    return { ok: false, output: "Invalid JSON arguments." };
  }

  const str = (key: string): string =>
    typeof args[key] === "string" ? (args[key] as string) : "";

  try {
    switch (name) {
      case "list_files": {
        const entries = await listWorkspace(workspace, str("path"));
        if (entries.length === 0) return { ok: true, output: "(empty)" };
        const lines = entries.map(
          (entry) =>
            `${entry.type === "directory" ? "dir " : "file"} ${entry.path}${
              entry.type === "file" && entry.size !== undefined ? ` (${entry.size} B)` : ""
            }`,
        );
        return { ok: true, output: lines.join("\n") };
      }
      case "read_file": {
        const res = await readWorkspaceFile(workspace, str("path"));
        return {
          ok: true,
          output: res.truncated
            ? `${res.content}\n\n[truncated: file is larger than the read limit]`
            : res.content || "(empty file)",
        };
      }
      case "write_file": {
        const res = await writeWorkspaceFile(workspace, str("path"), str("content"));
        return { ok: true, output: `Wrote ${res.bytes} bytes to ${res.path}.` };
      }
      case "edit_file": {
        const res = await editWorkspaceFile(
          workspace,
          str("path"),
          str("old_string"),
          str("new_string"),
          args.replace_all === true,
        );
        return {
          ok: true,
          output: `Updated ${res.path} (${res.replacements} replacement(s)).`,
        };
      }
      case "delete_path": {
        const res = await deleteWorkspacePath(workspace, str("path"));
        return { ok: true, output: `Deleted ${res.path}.` };
      }
      case "search_files": {
        const res = await searchWorkspace(workspace, str("query"), str("path"));
        if (res.matches.length === 0) return { ok: true, output: "No matches." };
        const lines = res.matches.map(
          (match) => `${match.path}:${match.line}: ${match.text}`,
        );
        if (res.truncated) lines.push("[results truncated]");
        return { ok: true, output: lines.join("\n") };
      }
      case "rename_path": {
        const res = await renameWorkspacePath(workspace, str("from"), str("to"));
        return { ok: true, output: `Renamed ${res.from} to ${res.to}.` };
      }
      case "read_docx": {
        const content = await readDocxFile(workspace, str("path"));
        return { ok: true, output: limitTextOutput(content.text) || "(empty document)" };
      }
      case "write_docx": {
        const res = await writeDocxFile(
          workspace,
          str("path"),
          str("markdown"),
          str("title") || undefined,
        );
        return { ok: true, output: `Wrote Word document ${res.path} (${res.bytes} bytes).` };
      }
      case "read_xlsx": {
        const sheets = await readXlsxFile(workspace, str("path"));
        return {
          ok: true,
          output: limitTextOutput(JSON.stringify({ sheets })),
        };
      }
      case "write_xlsx": {
        if (!Array.isArray(args.sheets)) throw new Error("sheets must be an array.");
        const sheets: SheetData[] = (args.sheets as Array<Record<string, unknown>>).map(
          (sheet) => ({
            name: typeof sheet.name === "string" ? sheet.name : "Sheet",
            rows: Array.isArray(sheet.rows)
              ? (sheet.rows as unknown[][]).map((row) =>
                  (Array.isArray(row) ? row : [row]).map((cell) =>
                    cell === null || cell === undefined ? "" : String(cell),
                  ),
                )
              : [],
          }),
        );
        const res = await writeXlsxFile(workspace, str("path"), sheets);
        return {
          ok: true,
          output: `Wrote spreadsheet ${res.path} (${res.bytes} bytes, ${sheets.length} sheet(s)).`,
        };
      }
      case "read_pptx": {
        const slides = await readPptxFile(workspace, str("path"));
        return {
          ok: true,
          output: limitTextOutput(JSON.stringify({ slides })),
        };
      }
      case "write_pptx": {
        if (!Array.isArray(args.slides)) throw new Error("slides must be an array.");
        const slides: SlideData[] = (args.slides as Array<Record<string, unknown>>).map(
          (slide) => ({
            title: typeof slide.title === "string" ? slide.title : "Untitled",
            bullets: Array.isArray(slide.bullets)
              ? (slide.bullets as unknown[]).map((item) => String(item))
              : [],
            notes: typeof slide.notes === "string" ? slide.notes : undefined,
          }),
        );
        const res = await writePptxFile(workspace, str("path"), slides);
        return {
          ok: true,
          output: `Wrote presentation ${res.path} (${res.bytes} bytes, ${slides.length} slide(s)).`,
        };
      }
      case "run_command": {
        const command = str("command").trim();
        if (!command) throw new Error("command is required.");
        const timeoutMs = typeof args.timeout_ms === "number" ? args.timeout_ms : 30000;
        const result = await runCommand({
          workspace,
          command,
          cwd: str("cwd") || undefined,
          timeoutMs,
        });
        const clip = (text: string) =>
          text.length > 20000 ? `${text.slice(0, 20000)}\n[truncated]` : text;
        const parts = [`exit code: ${result.code}`];
        if (result.error) parts.push(`error: ${result.error}`);
        parts.push(`stdout:\n${clip(result.stdout) || "(empty)"}`);
        parts.push(`stderr:\n${clip(result.stderr) || "(empty)"}`);
        return {
          ok: result.code === 0 && !result.error,
          output: parts.join("\n"),
        };
      }
      case "phone_control": {
        markPhoneControlUsed();
        const action = str("action");
        switch (action) {
          case "screen":
            return { ok: true, output: await phoneDumpScreen() };
          case "tap":
            return {
              ok: true,
              output: await phoneTap(Number(args.x) || 0, Number(args.y) || 0),
            };
          case "swipe":
            return {
              ok: true,
              output: await phoneSwipe(
                Number(args.x1) || 0,
                Number(args.y1) || 0,
                Number(args.x2) || 0,
                Number(args.y2) || 0,
                Number(args.duration_ms) || 300,
              ),
            };
          case "click_text":
            return { ok: true, output: await phoneClickText(str("text")) };
          case "input_text":
            return { ok: true, output: await phoneInputText(str("text")) };
          case "key":
            return { ok: true, output: await phoneKey(str("key") || "back") };
          case "open_app":
            return { ok: true, output: await phoneOpenApp(str("app")) };
          case "list_apps":
            return { ok: true, output: await phoneListApps() };
          case "screenshot": {
            const base64 = await phoneScreenshotBase64();
            const path = `screenshots/screen_${Date.now()}.png`;
            const saved = await writeWorkspaceBinary(workspace, path, base64ToBytes(base64));
            return {
              ok: true,
              output: `已保存截图到 ${saved.path}（${saved.bytes} 字节）。`,
            };
          }
          default:
            return { ok: false, output: `未知的手机控制操作: ${action}` };
        }
      }
      case "web_search": {
        const query = str("query").trim();
        if (!query) throw new Error("query is required.");
        const results = await webSearch(query, Number(args.limit) || 6);
        return { ok: true, output: formatSearchResults(results) };
      }
      case "update_plan": {
        if (!Array.isArray(args.steps)) throw new Error("steps must be an array.");
        const lines = (args.steps as Array<Record<string, unknown>>).map((step, index) => {
          const title = typeof step.title === "string" ? step.title : "";
          const status =
            step.status === "done" ? "[x]" : step.status === "in_progress" ? "[~]" : "[ ]";
          return `${index + 1}. ${status} ${title}`;
        });
        return { ok: true, output: `当前计划:\n${lines.join("\n")}` };
      }
      case "glob_files": {
        const pattern = str("pattern").trim();
        if (!pattern) throw new Error("pattern is required.");
        const regex = globToRegex(pattern.replace(/\\/g, "/").replace(/^\.?\//, ""));
        const entries = await listWorkspace(workspace, str("path"));
        const matched = entries
          .filter((entry) => entry.type === "file" && regex.test(entry.path))
          .map((entry) => entry.path);
        if (matched.length === 0) return { ok: true, output: "No files matched." };
        const shown = matched.slice(0, 200);
        if (matched.length > shown.length) shown.push(`[${matched.length - 200} more files]`);
        return { ok: true, output: shown.join("\n") };
      }
      case "task": {
        if (!ctx?.runSubAgent) throw new Error("task tool is not available here.");
        const prompt = str("prompt").trim();
        if (!prompt) throw new Error("prompt is required.");
        const description = str("description").trim() || "sub-task";
        const output = await ctx.runSubAgent(prompt, description);
        return { ok: true, output };
      }
      case "translate_text": {
        const settings = ctx?.settings;
        if (!settings) throw new Error("translation requires settings");
        const text = str("text");
        const target = str("target");
        if (!text.trim()) throw new Error("text is required");
        if (!target) throw new Error("target is required");
        const translated = await translateLongText(
          settings,
          text,
          { target, source: str("source") || undefined },
          ctx.abort ?? NOOP_ABORT,
        );
        return { ok: true, output: limitTextOutput(translated) };
      }
      case "translate_document": {
        const settings = ctx?.settings;
        if (!settings) throw new Error("translation requires settings");
        const source = await readTextDocument(workspace, str("path"));
        const target = str("target");
        if (!target) throw new Error("target is required");
        const translated = await translateLongText(
          settings,
          source.text,
          { target, source: str("source") || undefined },
          ctx.abort ?? NOOP_ABORT,
        );
        const base = str("path").replace(/\.[^.]+$/, "");
        const safeTarget = target.replace(/[^\w\u4e00-\u9fa5-]/g, "").slice(0, 20) || "translated";
        const output = str("output") || `${base}.${safeTarget}.docx`;
        const title = str("path").split("/").pop()?.replace(/\.[^.]+$/, "") || "译文";
        const bytes = await markdownToDocxBytes(translated, title, { footerText: title });
        const saved = await writeWorkspaceBinary(workspace, output, bytes);
        return {
          ok: true,
          output: `已翻译并保存为 ${saved.path}（${saved.bytes} 字节）。\n译文预览：\n${limitTextOutput(translated).slice(0, 1200)}`,
        };
      }
      case "compare_documents": {
        const pathA = str("path_a");
        const pathB = str("path_b");
        const a = await readTextDocument(workspace, pathA);
        const b = await readTextDocument(workspace, pathB);
        const segments = diffParagraphs(splitParagraphs(a.text), splitParagraphs(b.text));
        const markdown = diffToMarkdown(segments);
        const output = str("output") || "compare-report.docx";
        const nameA = pathA.split("/").pop()?.replace(/\.[^.]+$/, "") || "A";
        const nameB = pathB.split("/").pop()?.replace(/\.[^.]+$/, "") || "B";
        const bytes = await diffToDocxBytes(segments, `文档对比：${nameA} ↔ ${nameB}`);
        const saved = await writeWorkspaceBinary(workspace, output, bytes);
        return {
          ok: true,
          output: `${markdown}\n\n已生成对比报告 ${saved.path}（${saved.bytes} 字节）。`,
        };
      }
      case "write_report": {
        const title = str("title");
        if (!title) throw new Error("title is required");
        const sections = Array.isArray(args.sections)
          ? (args.sections as Array<Record<string, unknown>>)
          : [];
        const parts: string[] = [];
        for (const section of sections) {
          const heading = typeof section.heading === "string" ? section.heading : "";
          const body = typeof section.body === "string" ? section.body : "";
          if (heading) parts.push(`## ${heading}\n\n${body}`);
        }
        if (str("summary")) parts.push(`## 摘要\n\n${str("summary")}`);
        if (str("conclusion")) parts.push(`## 结论与建议\n\n${str("conclusion")}`);
        const bytes = await markdownToDocxBytes(parts.join("\n\n"), title, {
          subtitle: str("subtitle") || undefined,
          author: str("author") || undefined,
          date: str("date") || new Date().toISOString().slice(0, 10),
          footerText: title,
          includeToc: true,
        });
        const saved = await writeWorkspaceBinary(workspace, str("path"), bytes);
        return {
          ok: true,
          output: `已生成正式报告 ${saved.path}（${saved.bytes} 字节），含封面、目录、分节正文与页码。`,
        };
      }
      case "write_pdf": {
        const markdown = str("markdown");
        if (!markdown.trim()) throw new Error("markdown is required");
        const result = await writePdfDocument({
          workspace,
          path: str("path") || "document.pdf",
          title: str("title") || undefined,
          markdown,
        });
        return {
          ok: true,
          output: `已生成 PDF ${result.path}（${result.bytes} 字节）。`,
        };
      }
      case "list_external_dir": {
        const entries = await listExternalDir(str("path"));
        if (entries.length === 0) return { ok: true, output: "(空目录)" };
        const lines = entries.map(
          (entry) =>
            `${entry.type === "directory" ? "dir " : "file"} ${entry.name}${
              entry.type === "file" ? ` (${entry.size} B)` : ""
            }`,
        );
        return { ok: true, output: lines.join("\n") };
      }
      case "read_external_file": {
        const result = await readExternalText(str("path"));
        return {
          ok: true,
          output: result.truncated
            ? `${result.text}\n\n[文件较大，已截断]`
            : result.text || "(空文件)",
        };
      }
      case "write_external_file": {
        const result = await writeExternalText(str("path"), str("content"));
        return { ok: true, output: `已写入 ${result.bytes} 字节到 ${str("path")}。` };
      }
      case "delete_external_path": {
        await deleteExternalPath(str("path"));
        return { ok: true, output: `已删除 ${str("path")}。` };
      }
      case "read_csv": {
        const file = await readWorkspaceFile(workspace, str("path"));
        const rows = parseCsv(file.content);
        return { ok: true, output: limitTextOutput(JSON.stringify({ rows })) };
      }
      case "write_csv": {
        if (!Array.isArray(args.rows)) throw new Error("rows must be an array.");
        const rows = (args.rows as unknown[][]).map((row) =>
          (Array.isArray(row) ? row : [row]).map((cell) =>
            cell === null || cell === undefined ? "" : String(cell),
          ),
        );
        const csv = toCsv(rows);
        const saved = await writeWorkspaceFile(workspace, str("path"), csv);
        return { ok: true, output: `已写入 ${saved.path}（${saved.bytes} 字节，${rows.length} 行）。` };
      }
      case "save_memory": {
        const content = str("content").trim();
        if (!content) throw new Error("content is required");
        let existing = "";
        try {
          existing = (await readWorkspaceFile(workspace, "memory.md")).content;
        } catch {
          existing = "";
        }
        const entry = `\n## ${new Date().toISOString().slice(0, 10)}\n\n${content}\n`;
        await writeWorkspaceFile(workspace, "memory.md", `${existing}${entry}`);
        return { ok: true, output: "已保存到长期记忆（memory.md）。" };
      }
      case "read_memory": {
        try {
          const memory = await readWorkspaceFile(workspace, "memory.md");
          return { ok: true, output: memory.content || "(暂无记忆)" };
        } catch {
          return { ok: true, output: "(暂无记忆)" };
        }
      }
      case "http_request": {
        const url = str("url");
        if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) URLs are supported.");
        const method = (str("method") || "GET").toUpperCase();
        const headers: Record<string, string> = {};
        if (args.headers && typeof args.headers === "object") {
          for (const [key, value] of Object.entries(args.headers as Record<string, unknown>)) {
            if (typeof value === "string" || typeof value === "number") {
              headers[key] = String(value);
            }
          }
        }
        const response = await httpRequestText({
          url,
          method,
          headers: { Accept: "application/json,text/plain,*/*", ...headers },
          body: str("body") || undefined,
        });
        const clipped =
          response.text.length > MAX_WEB_CHARS
            ? `${response.text.slice(0, MAX_WEB_CHARS)}\n[truncated]`
            : response.text;
        return { ok: true, output: `HTTP ${response.status}\n\n${clipped || "(empty body)"}` };
      }
      case "fetch_url": {
        const url = str("url");
        if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) URLs are supported.");
        const raw = await httpGetText(url, { Accept: "text/html,text/plain,*/*" });
        const looksLikeHtml = /^\s*<!doctype html|^\s*<html|<body/i.test(raw);
        const text = looksLikeHtml ? htmlToPlainText(raw) : raw.trim();
        const clipped =
          text.length > MAX_WEB_CHARS
            ? `${text.slice(0, MAX_WEB_CHARS)}\n[truncated]`
            : text;
        return { ok: true, output: clipped || "(empty response)" };
      }
      default:
        return { ok: false, output: `Unknown tool: ${name}` };
    }
  } catch (error) {
    return {
      ok: false,
      output: error instanceof Error ? error.message : String(error),
    };
  }
}
