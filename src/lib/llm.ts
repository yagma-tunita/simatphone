import { httpGetJson, openStream } from "./native-http";
import { TOOL_DEFINITIONS } from "./tools";
import { Settings, ToolCall } from "./types";

export interface ApiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface ChatStreamResult {
  content: string;
  reasoning: string;
  toolCalls: ToolCall[];
  finishReason: string | null;
  aborted: boolean;
}

export interface ChatStreamCallbacks {
  onContent?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}

export interface AbortHandle {
  aborted: boolean;
  abort: () => void;
}

function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}

export function friendlyHttpError(message: string): string {
  const raw = message.replace(/^HTTP \d+:\s*/, "").slice(0, 300);
  const statusMatch = message.match(/HTTP (\d{3})/);
  const status = statusMatch ? Number(statusMatch[1]) : 0;
  if (status === 401 || status === 403) {
    return `认证失败（HTTP ${status}）：API 密钥无效，或者密钥与“接口地址”不属于同一个服务商。请到设置里检查这两项是否配套。\n详细信息：${raw}`;
  }
  if (status === 404) {
    return `接口地址不正确（HTTP 404）：请检查设置里的“接口地址”，通常应以 /v1 结尾，例如 https://api.deepseek.com/v1。\n详细信息：${raw}`;
  }
  if (status === 400) {
    return `请求被拒绝（HTTP 400）：可能是模型名称不存在，或该模型不支持工具调用。请在设置里重新选择模型。\n详细信息：${raw}`;
  }
  if (status === 429) {
    return `请求过于频繁或额度不足（HTTP 429）：请稍后再试，或检查账户余额。\n详细信息：${raw}`;
  }
  if (status >= 500) {
    return `模型服务暂时不可用（HTTP ${status}）：请稍后重试。\n详细信息：${raw}`;
  }
  return message;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        }
        return "";
      })
      .join("");
  }
  return "";
}

export async function streamChatCompletion(options: {
  settings: Settings;
  messages: ApiMessage[];
  callbacks: ChatStreamCallbacks;
  abort: AbortHandle;
  enableTools?: boolean;
}): Promise<ChatStreamResult> {
  const { settings, messages, callbacks, abort } = options;
  const enableTools = options.enableTools !== false;
  const body: Record<string, unknown> = {
    model: settings.model,
    messages,
    stream: true,
    max_tokens: 8192,
  };
  if (enableTools) {
    body.tools = TOOL_DEFINITIONS;
    body.tool_choice = "auto";
  }

  const result: ChatStreamResult = {
    content: "",
    reasoning: "",
    toolCalls: [],
    finishReason: null,
    aborted: false,
  };

  const partialCalls = new Map<
    number,
    { id: string; name: string; arguments: string }
  >();
  let raw = "";
  let sawSse = false;
  let buffer = "";

  const mergeToolCalls = (calls: unknown) => {
    if (!Array.isArray(calls)) return;
    calls.forEach((entry, position) => {
      if (!entry || typeof entry !== "object") return;
      const call = entry as {
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      };
      const index = typeof call.index === "number" ? call.index : position;
      const current = partialCalls.get(index) ?? { id: "", name: "", arguments: "" };
      if (typeof call.id === "string" && call.id) current.id = call.id;
      if (call.function?.name) current.name += call.function.name;
      if (call.function?.arguments) current.arguments += call.function.arguments;
      partialCalls.set(index, current);
    });
  };

  const applyContent = (delta: Record<string, unknown>) => {
    const contentText = textFromContent(delta.content);
    if (contentText) {
      result.content += contentText;
      callbacks.onContent?.(contentText);
    }
    const reasoningText =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    if (reasoningText) {
      result.reasoning += reasoningText;
      callbacks.onReasoning?.(reasoningText);
    }
    mergeToolCalls(delta.tool_calls);
  };

  const applyChunk = (chunk: unknown) => {
    if (!chunk || typeof chunk !== "object") return;
    const choices = (chunk as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || choices.length === 0) return;
    const choice = choices[0] as {
      delta?: Record<string, unknown>;
      message?: Record<string, unknown>;
      finish_reason?: string | null;
    };
    if (choice.delta) applyContent(choice.delta);
    if (choice.message) applyContent(choice.message);
    if (choice.finish_reason) result.finishReason = choice.finish_reason;
  };

  const handleSseLine = (line: string) => {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload) return;
    if (payload === "[DONE]") {
      result.finishReason = result.finishReason ?? "stop";
      return;
    }
    try {
      applyChunk(JSON.parse(payload));
    } catch {
      // Ignore malformed keep-alive lines.
    }
  };

  const handle = openStream({
    url: `${trimBaseUrl(settings.baseUrl)}/chat/completions`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify(body),
    onChunk: (chunk) => {
      raw += chunk;
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (line.startsWith("data:")) sawSse = true;
        handleSseLine(line);
      }
    },
  });

  const previousAbort = abort.abort;
  abort.abort = () => {
    result.aborted = true;
    handle.abort();
    previousAbort();
  };

  try {
    try {
      await handle.response;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(friendlyHttpError(message));
    }
    if (buffer) {
      if (buffer.startsWith("data:")) sawSse = true;
      handleSseLine(buffer);
    }
    if (!sawSse && raw.trim()) {
      try {
        applyChunk(JSON.parse(raw));
      } catch {
        throw new Error(`Unexpected response: ${raw.slice(0, 300)}`);
      }
    }
  } finally {
    abort.abort = previousAbort;
  }

  const ordered = [...partialCalls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, call], index) => ({
      id: call.id || `call_${Date.now().toString(36)}_${index}`,
      name: call.name,
      arguments: call.arguments || "{}",
    }))
    .filter((call) => call.name);

  result.toolCalls = ordered;
  if (result.aborted) result.finishReason = "aborted";
  return result;
}

export function modelsUrlFor(baseUrl: string): string {
  const base = trimBaseUrl(baseUrl);
  if (/\/openai\/v1$/.test(base)) {
    return base.replace(/\/openai\/v1$/, "/v1/models");
  }
  return `${base}/models`;
}

const NON_CHAT_TYPES = new Set([
  "image",
  "video",
  "embedding",
  "speech",
  "transcription",
  "audio",
  "systemone",
  "moderation",
  "rerank",
]);

export async function fetchModels(settings: Settings): Promise<string[]> {
  const url = modelsUrlFor(settings.baseUrl);
  let data: unknown;
  try {
    data = await httpGetJson<unknown>(url, {
      Authorization: `Bearer ${settings.apiKey}`,
      Accept: "application/json",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(friendlyHttpError(message));
  }

  const list: unknown[] = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { data?: unknown }).data)
      ? ((data as { data: unknown[] }).data)
      : [];

  const ids: string[] = [];
  for (const item of list) {
    if (typeof item === "string") {
      ids.push(item);
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; type?: unknown };
    if (typeof record.id !== "string") continue;
    if (typeof record.type === "string" && NON_CHAT_TYPES.has(record.type)) continue;
    ids.push(record.id);
  }
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}
