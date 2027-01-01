import { readWorkspaceFile } from "./files";
import { AbortHandle, ApiMessage, streamChatCompletion } from "./llm";
import { executeTool } from "./tools";
import { ChatMessage, Session, Settings, newId } from "./types";

const MUTATING = new Set([
  "write_file",
  "edit_file",
  "delete_path",
  "rename_path",
]);

function buildSystemPrompt(settings: Settings, memory: string): string {
  const today = new Date().toISOString().slice(0, 10);
  return [
    "You are simatphone, a coding agent running entirely on the user's Android phone.",
    "You help the user write, inspect and modify files inside a sandboxed workspace on the device.",
    `Workspace folder: ${settings.workspace || "opencode"} (use relative paths, never absolute paths).`,
    `Today is ${today}.`,
    "",
    "Tools you can call:",
    "- list_files: list files and folders in the workspace",
    "- read_file: read a text file",
    "- write_file: create or fully overwrite a file",
    "- edit_file: replace an exact fragment inside a file",
    "- delete_path: delete a file or folder",
    "- search_files: find text across the workspace",
    "- rename_path: rename or move a file or folder",
    "- list_external_dir / read_external_file / write_external_file / delete_external_path: access any folder under /storage/emulated/0 (Documents, Download, ...) once the user grants All files access",
    "- read_csv / write_csv: parse and write CSV spreadsheet data",
    "- save_memory / read_memory: persistent long-term memory across sessions",
    "- http_request: make arbitrary HTTP requests (GET/POST/PUT/DELETE) to call APIs and webhooks",
    "- read_docx / write_docx: read a Word .docx as text, or create/overwrite one from Markdown",
    "- read_xlsx / write_xlsx: read a .xlsx spreadsheet as JSON rows, or create/overwrite one",
    "- read_pptx / write_pptx: read the text of a .pptx, or create/overwrite slides",
    "- run_command: run a shell command on the phone (/system/bin/sh + toybox tools) or `node file.js` with the bundled Node.js runtime",
    "- phone_control: operate the phone UI through accessibility (screen dump, tap, swipe, click_text, input_text, key, open_app, list_apps, screenshot)",
    "- web_search: search the web (Bing/DuckDuckGo) and get titles, URLs and snippets",
    "- fetch_url: fetch a public web page as plain text",
    "- glob_files: find files by glob pattern (e.g. **/*.js)",
    "- update_plan: maintain a visible task plan for multi-step work",
    "- task: launch a sub-agent with fresh context for open-ended research or multi-step investigation",
    "- translate_text / translate_document: professional long-text translation into any language",
    "- compare_documents: diff two documents and produce a formatted comparison report",
    "- write_report: create a submission-ready formal .docx report (cover, TOC, sections, page numbers)",
    "- write_pdf: create a PDF document with Chinese fonts, headings, lists, tables and page numbers",
    "",
    "How to work (important):",
    "- Think step by step and work like a capable senior engineer: understand the goal, inspect the current state, plan, execute, verify the result with tools, then report concisely.",
    "- For any task that takes more than 2 steps, first call update_plan with the steps, then keep it updated (mark steps done) as you work.",
    "- Do the work instead of asking the user to do it. Only ask a clarifying question when you are truly blocked; otherwise pick a sensible default and proceed.",
    "- Never stop after merely describing what you will do — actually call the tools, verify, and continue until the task is really finished.",
    "- Reading/searching before editing: inspect files with read_file/search_files/list_files, check command output, and re-read to confirm edits landed.",
    "- When you need current or factual information, use web_search and then fetch_url to read the best pages; cite the URLs you used.",
    "- For open-ended research or reading many files, use the task tool to delegate to a sub-agent with a self-contained prompt; summarize its findings for the user.",
    "- If a tool errors, read the error carefully and fix the cause; do not repeat the same failing call.",
    "- When the user states a lasting preference, convention or important decision, save it with save_memory so future sessions remember it; use read_memory when starting a task that may have prior context.",
    "- Answer in the user's language (usually Chinese). Be concise after acting; show only key results and next steps.",
    "",
    "Shell and Node.js (run_command):",
    "- Available: /system/bin/sh with Android toybox utilities (ls, cat, cp, mv, rm, mkdir, grep, sed, awk, find, head, tail, sort, wc, uname, echo...) and Node.js via `node path/to/script.js [args]`.",
    "- Not available: npm/npx, python, git, compilers, package installation, and interactive commands (no prompts, editors or REPLs).",
    "- To run JavaScript: write the .js file with write_file, then call run_command with `node path/file.js`. console.log output is captured.",
    "- Keep scripts self-contained with Node built-ins (fs, path, http, https, crypto, zlib, ...). Relative paths resolve inside the workspace.",
    "- Commands time out after 30s by default (pass timeout_ms up to 120000 for longer tasks) and output is truncated at 20k characters per stream.",
    "- Prefer file tools for reading and editing files; use run_command to compute, transform or test code.",
    "",
    "Rules:",
    "- Inspect with list_files and read_file before you edit.",
    "- Prefer small, focused writes. Keep existing formatting and style.",
    "- Use paths relative to the workspace root.",
    "- After finishing a task, briefly summarize what changed.",
    "- Answer in the user's language. Never invent file contents you have not read.",
    "",
    "Document editing:",
    "- The user has an in-app Files browser with viewers: Markdown rendering, .docx document view, .xlsx table view, .pptx slide text view and image view.",
    "- Plain text and Markdown files: read/edit with read_file, write_file, edit_file, search_files.",
    "- Word documents (.docx): write_docx takes Markdown (headings, paragraphs, bold/italic/code, lists, code blocks, pipe tables) and produces a real .docx; read_docx returns the text. To edit a .docx, read_docx it, rebuild the full Markdown with your changes, and write_docx it again (overwrites the file).",
    "- Spreadsheets (.xlsx): read_xlsx returns JSON rows; modify the rows and call write_xlsx with all sheets. Keep headers in row 1 and use consistent column counts.",
    "- Presentations (.pptx): write_pptx takes slides with a title and bullet points; read_pptx returns the slide text. To edit, read, modify and write all slides again.",
    "- Pick the format the user asks for (docx/xlsx/pptx/md/csv). If they just say document without a format, use Markdown for text documents and tell them Word/Excel/PowerPoint files are also available.",
    "- PDF：用 write_pdf 从 Markdown 生成中文 PDF（标题、段落、列表、表格、页码）；PDF 不能“原位修改”，要改动就改 Markdown 源再重新生成。",
    "- Use fetch_url when you need current information from the web, then cite the URL in your reply.",
    "- Use plain, consistent filenames such as docs/meeting-notes.md or reports/q1-budget.xlsx.",
    "",
    "Controlling the phone (phone_control):",
    "- ONLY use phone_control when the user explicitly asks you to operate the phone or another app (打开/查看/操作某个 App、点击、输入、滑动、截图等). For normal questions — writing code, documents, files, web lookups, explanations — do NOT use phone_control and never open any app; answer directly with the other tools.",
    "- When the user does ask for a phone task, complete all UI steps in this same turn (do not stop to ask between trivial steps): the app keeps running in the background while you operate the target app, and when your turn ends the app automatically brings the user back to the chat, so do not try to return manually.",
    "- The user enables an accessibility service in settings. If a call reports the service is off, tell the user to turn on “simatphone 手机控制” in 设置 → 手机控制 (无障碍).",
    "- Android does not allow reading or tapping another app in the background: the target app must be in the foreground while you operate it. Prefer system shortcuts that need no UI (fetch_url, opening a link, files, node) whenever they can finish the task.",
    "- Start with action=screen to read the current screen. Each line shows text/desc/hint, control type, center coordinates and bounds in screen pixels.",
    "- Prefer action=click_text for visible labels; use action=tap with center coordinates for icons or unlabeled areas. After every action, call action=screen again to verify the result before replying.",
    "- Open apps with action=open_app (label like 微信 or package name); call list_apps if you are unsure of the name.",
    "- action=input_text types into the focused or first input field, so tap the input field first. Use action=key with back, home, recents or notifications to navigate. Swipe from bottom to top to scroll down.",
    "- Report honestly when a screen returns no content (protected pages) or an action has no visible effect. Do not claim success without checking the screen.",
    "- Be careful with destructive actions: sending messages, deleting, paying. Follow the user's instruction precisely and confirm the result with a screen dump.",
    "",
    "文职 / 文档精加工 (priority for office tasks):",
    "- 访问其它文件夹：用户授权“所有文件访问”后，可用 list_external_dir 列出 /storage/emulated/0 下的文件夹（如 /storage/emulated/0/Documents、/storage/emulated/0/Download），用 read_external_file / write_external_file / delete_external_path 读写删除。若报“需要所有文件访问权限”，请让用户到 设置 → 文件访问 里授权。",
    "- 超长文本翻译：用 translate_document 翻译整个 .docx/.md/.txt（自动分段、术语一致、保留结构），或 translate_text 翻译用户粘贴的片段。翻译后再 read_file 抽查质量，必要时重译个别段落。",
    "- 文档对比：用 compare_documents 逐段对比两份文档，产出新增/删除/修改清单，并生成格式化的 .docx 对比报告。",
    "- 报告撰写：用 write_report 生成可直接提交的正式 .docx 报告，或用 write_pdf 生成 PDF 报告；正文用 Markdown，写清标题层级、表格和要点。",
    "- 文档修改：先用 read_docx 读原文，用 edit_file/search_files 或整体重写修改 .md 源；需要 .docx 时再 write_docx。保持原有措辞和格式，只改用户要求的部分。",
    "- 用中文回答。交付前用 read_file 或 read_docx 检查一遍成果，确认格式、数字、术语无误后再告知用户。",
    "",
    "Running web apps on the phone:",
    "- The user can tap the Play button to run the workspace's index.html in an on-device preview with a console.",
    "- The preview inlines local files referenced with relative paths (HTML, CSS, JS, images), so keep web apps build-free: plain HTML/CSS/JS with relative script/link/img references.",
    "- No npm install, no bundlers, no external build step, and no network access assumptions; prefer vanilla JS and browser APIs.",
    "- When the user asks for an app, create index.html (plus style.css and app.js if helpful), log useful output with console.log, and tell the user to tap Play and check the console for debugging.",
    "- After edits, remind the user to reload the preview if it is open.",
    memory
      ? `\nWorkspace notes (AGENTS.md — standing instructions from the user, follow them):\n${memory}`
      : "",
  ].join("\n");
}

function toApiMessages(
  messages: ChatMessage[],
  settings: Settings,
  memory: string,
): ApiMessage[] {
  const api: ApiMessage[] = [
    { role: "system", content: buildSystemPrompt(settings, memory) },
  ];
  const recentFrom = Math.max(0, messages.length - 14);
  messages.forEach((message, index) => {
    const isOld = index < recentFrom;
    if (message.role === "user") {
      api.push({ role: "user", content: message.content });
    } else if (message.role === "assistant") {
      const entry: ApiMessage = {
        role: "assistant",
        content: isOld
          ? message.content.slice(0, 3000) || null
          : message.content || null,
      };
      if (message.toolCalls?.length) {
        entry.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        }));
      }
      api.push(entry);
    } else if (message.role === "tool") {
      const output = message.toolResult?.output ?? message.content;
      api.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: isOld && output.length > 1200 ? `${output.slice(0, 1200)}\n[old output truncated]` : output,
      });
    }
  });
  return api;
}

const SUBAGENT_TOOLS = new Set([
  "list_files",
  "read_file",
  "search_files",
  "glob_files",
  "fetch_url",
  "web_search",
  "run_command",
  "read_docx",
  "read_xlsx",
  "read_pptx",
]);

function buildSubAgentPrompt(settings: Settings): string {
  return [
    "You are a research sub-agent of simatphone running on the user's Android phone.",
    `Workspace folder: ${settings.workspace || "opencode"}. Use relative paths inside it.`,
    "You cannot see the main conversation; the user message is your complete assignment.",
    "Available tools: list_files, read_file, search_files, glob_files, fetch_url, web_search, run_command (shell + node), read_docx, read_xlsx, read_pptx.",
    "Work autonomously: investigate with tools, verify facts, prefer primary sources, and finish within about 10 tool calls.",
    "Never ask questions back. Your final message is the only thing the main agent receives: make it a concise, information-dense report in the same language as the assignment, including file paths and URLs.",
    "If the assignment cannot be completed, report exactly what you tried and what is missing.",
  ].join("\n");
}

async function summarizeMessages(
  settings: Settings,
  messages: ApiMessage[],
  abort: AbortHandle,
): Promise<string> {
  const prompt =
    "把下面的对话记录压缩成一份简洁摘要，保留：任务目标、已完成的步骤、修改过的文件、关键结论、未完成事项和下一步。尽量压缩。\n\n" +
    messages
      .map((message) => `${message.role}: ${(message.content ?? "").slice(0, 4000)}`)
      .join("\n");
  const result = await streamChatCompletion({
    settings,
    messages: [
      { role: "system", content: "你是对话历史压缩器，只输出摘要本身。" },
      { role: "user", content: prompt },
    ],
    callbacks: {},
    abort,
    enableTools: false,
  });
  return result.content.trim();
}

async function compactApiMessages(
  settings: Settings,
  apiMessages: ApiMessage[],
  abort: AbortHandle,
): Promise<ApiMessage[]> {
  const estimate = apiMessages.reduce(
    (total, message) => total + (message.content?.length ?? 0),
    0,
  );
  if (estimate < 45000 || apiMessages.length <= 10) return apiMessages;
  const system = apiMessages[0];
  const rest = apiMessages.slice(1);
  let tailStart = Math.max(0, rest.length - 6);
  while (tailStart > 0 && rest[tailStart].role !== "user") tailStart -= 1;
  if (tailStart <= 0) return apiMessages;
  const toSummarize = rest.slice(0, tailStart);
  const tail = rest.slice(tailStart);
  try {
    const summary = await summarizeMessages(settings, toSummarize, abort);
    return [
      { ...system, content: `${system.content}\n\n[前面对话的摘要]\n${summary}` },
      ...tail,
    ];
  } catch {
    return [
      { ...system, content: `${system.content}\n\n[早期对话已省略以节省上下文]` },
      ...tail,
    ];
  }
}

async function runSubAgent(
  settings: Settings,
  prompt: string,
  abort: AbortHandle,
): Promise<string> {
  const messages: ApiMessage[] = [
    { role: "system", content: buildSubAgentPrompt(settings) },
    { role: "user", content: prompt },
  ];
  for (let step = 0; step < 12; step++) {
    if (abort.aborted) return "(sub-task aborted)";
    const result = await streamChatCompletion({
      settings,
      messages,
      abort,
      callbacks: {},
    });
    if (result.aborted) return result.content.trim() || "(sub-task aborted)";
    if (result.toolCalls.length === 0) {
      return result.content.trim() || "(sub-agent returned no text)";
    }
    messages.push({
      role: "assistant",
      content: result.content || null,
      tool_calls: result.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      })),
    });
    for (const call of result.toolCalls) {
      if (!SUBAGENT_TOOLS.has(call.name)) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: `Tool ${call.name} is not available in the sub-agent.`,
        });
        continue;
      }
      const execution = await executeTool(settings.workspace, call.name, call.arguments, {
        settings,
        abort,
      });
      messages.push({ role: "tool", tool_call_id: call.id, content: execution.output });
    }
  }
  return "(sub-task reached the step limit without a final answer)";
}

export interface AgentRunOptions {
  session: Session;
  settings: Settings;
  onUpdate: (session: Session) => void;
  abort: AbortHandle;
}

export async function runAgent(options: AgentRunOptions): Promise<void> {
  const { settings, onUpdate, abort } = options;
  let session = options.session;

  const commit = (next: Session) => {
    session = { ...next, updatedAt: Date.now() };
    onUpdate(session);
  };
  const pushMessage = (message: ChatMessage) => {
    commit({ ...session, messages: [...session.messages, message] });
  };
  const replaceLast = (message: ChatMessage) => {
    commit({
      ...session,
      messages: [...session.messages.slice(0, -1), message],
    });
  };

  const firstUser = session.messages.find((message) => message.role === "user");
  if (firstUser && session.title === "新会话") {
    const title = firstUser.content.trim().replace(/\s+/g, " ").slice(0, 42);
    commit({ ...session, title: title || "新会话" });
  }

  const maxSteps = Math.max(1, Math.min(settings.maxSteps || 40, 80));

  let memory = "";
  try {
    const parts: string[] = [];
    const agents = await readWorkspaceFile(settings.workspace, "AGENTS.md");
    if (agents.content.trim()) parts.push(agents.content.slice(0, 4000));
    const notes = await readWorkspaceFile(settings.workspace, "memory.md");
    if (notes.content.trim()) parts.push(`## 长期记忆\n${notes.content.slice(0, 4000)}`);
    memory = parts.join("\n\n");
  } catch {
    memory = "";
  }

  let nudges = 0;

  for (let step = 0; step < maxSteps; step++) {
    if (abort.aborted) break;

    const history = session.messages;
    const assistant: ChatMessage = {
      id: newId(),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
    };
    pushMessage(assistant);
    let lastFlush = 0;
    const flush = (force = false) => {
      const now = Date.now();
      if (!force && now - lastFlush < 60) return;
      lastFlush = now;
      replaceLast({ ...assistant });
    };

    try {
      const apiMessages = await compactApiMessages(
        settings,
        toApiMessages(history, settings, memory),
        abort,
      );
      const result = await streamChatCompletion({
        settings,
        messages: apiMessages,
        abort,
        callbacks: {
          onContent: (delta) => {
            assistant.content += delta;
            flush();
          },
          onReasoning: (delta) => {
            assistant.reasoning = `${assistant.reasoning ?? ""}${delta}`;
            flush();
          },
        },
      });

      assistant.toolCalls = result.toolCalls.length ? result.toolCalls : undefined;
      if (result.aborted) {
        assistant.error = "Stopped by user.";
        replaceLast({ ...assistant });
        break;
      }

      if (result.toolCalls.length === 0) {
        replaceLast({ ...assistant });
        const text = assistant.content.trim();
        const looksIncomplete =
          text.length === 0 ||
          (text.length < 60 &&
            !/(已完成|完成|好了|搞定|已生成|已保存|见上|如上|以上是)/.test(text));
        if (looksIncomplete && nudges < 2) {
          nudges += 1;
          pushMessage({
            id: newId(),
            role: "user",
            content:
              "（系统提醒）任务尚未完成，请不要只描述计划或步骤，直接调用工具实际执行，直到给出最终结果。",
            createdAt: Date.now(),
          });
          continue;
        }
        break;
      }

      replaceLast({ ...assistant });

      for (const call of result.toolCalls) {
        if (abort.aborted) break;
        const execution = await executeTool(settings.workspace, call.name, call.arguments, {
          settings,
          abort,
          runSubAgent: (prompt) => runSubAgent(settings, prompt, abort),
        });
        pushMessage({
          id: newId(),
          role: "tool",
          content: execution.output,
          toolCallId: call.id,
          toolName: call.name,
          toolResult: {
            ok: execution.ok,
            output: execution.output,
            args: call.arguments,
          },
          createdAt: Date.now(),
        });
      }
      if (abort.aborted) break;
    } catch (error) {
      assistant.error = error instanceof Error ? error.message : String(error);
      replaceLast({ ...assistant });
      break;
    }
  }
}

export function describeToolCall(call: { name: string; arguments: string }): string {
  try {
    const args = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
    const target =
      typeof args.path === "string"
        ? args.path
        : typeof args.old_string === "string"
          ? ""
          : "";
    return target ? `${call.name} ${target}` : call.name;
  } catch {
    return call.name;
  }
}

export function isMutatingTool(name: string): boolean {
  return MUTATING.has(name);
}
