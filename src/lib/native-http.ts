import { Capacitor, registerPlugin } from "@capacitor/core";

interface NativeStreamOptions {
  requestId: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

interface ListenerHandle {
  remove: () => Promise<void>;
}

interface NativeHttpPlugin {
  stream(options: NativeStreamOptions): Promise<{ started: boolean }>;
  abort(options: { requestId: string }): Promise<void>;
  addListener(
    event: "chunk",
    callback: (event: { requestId: string; data: string }) => void,
  ): Promise<ListenerHandle>;
  addListener(
    event: "done",
    callback: (event: { requestId: string; status: number }) => void,
  ): Promise<ListenerHandle>;
  addListener(
    event: "error",
    callback: (event: { requestId: string; message: string }) => void,
  ): Promise<ListenerHandle>;
}

const NativeHttp = registerPlugin<NativeHttpPlugin>("NativeHttp");

export interface StreamResponse {
  status: number;
}

export interface OpenStreamOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  onChunk: (chunk: string) => void;
}

export interface StreamHandle {
  response: Promise<StreamResponse>;
  abort: () => void;
}

function makeRequestId(): string {
  return `r_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function openStream(options: OpenStreamOptions): StreamHandle {
  if (Capacitor.isNativePlatform()) {
    return openNativeStream(options);
  }
  return openWebStream(options);
}

function openNativeStream(options: OpenStreamOptions): StreamHandle {
  const requestId = makeRequestId();
  let settled = false;
  let resolveResponse!: (value: StreamResponse) => void;
  let rejectResponse!: (reason: Error) => void;
  const response = new Promise<StreamResponse>((resolve, reject) => {
    resolveResponse = resolve;
    rejectResponse = reject;
  });

  const handles: ListenerHandle[] = [];

  const cleanup = () => {
    for (const handle of handles) {
      handle.remove().catch(() => {});
    }
    handles.length = 0;
  };

  const finish = (fn: () => void) => {
    if (settled) return;
    settled = true;
    cleanup();
    fn();
  };

  Promise.all([
    NativeHttp.addListener("chunk", (event) => {
      if (event.requestId !== requestId) return;
      options.onChunk(event.data);
    }),
    NativeHttp.addListener("done", (event) => {
      if (event.requestId !== requestId) return;
      finish(() => resolveResponse({ status: event.status ?? 200 }));
    }),
    NativeHttp.addListener("error", (event) => {
      if (event.requestId !== requestId) return;
      finish(() => rejectResponse(new Error(event.message || "Request failed")));
    }),
  ]).then((registered) => {
    registered.forEach((handle) => handles.push(handle));
    NativeHttp.stream({
      requestId,
      url: options.url,
      method: options.method ?? "POST",
      headers: options.headers ?? {},
      body: options.body,
    }).catch((error: unknown) => {
      finish(() =>
        rejectResponse(error instanceof Error ? error : new Error(String(error))),
      );
    });
  });

  return {
    response,
    abort: () => {
      finish(() => resolveResponse({ status: 0 }));
      NativeHttp.abort({ requestId }).catch(() => {});
    },
  };
}

function openWebStream(options: OpenStreamOptions): StreamHandle {
  const controller = new AbortController();
  const response = (async () => {
    const res = await fetch(options.url, {
      method: options.method ?? "POST",
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 500)}`);
    }
    if (!res.body) {
      options.onChunk(await res.text());
      return { status: res.status };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      options.onChunk(decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) options.onChunk(tail);
    return { status: res.status };
  })();

  return {
    response,
    abort: () => controller.abort(),
  };
}

export async function httpGetText(
  url: string,
  headers: Record<string, string> = {},
): Promise<string> {
  let text = "";
  const streamed = openStream({
    url,
    method: "GET",
    headers,
    onChunk: (chunk) => {
      text += chunk;
    },
  });
  const res = await streamed.response;
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return text;
}

export async function httpRequestText(options: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; text: string }> {
  let text = "";
  const streamed = openStream({
    url: options.url,
    method: options.method ?? "GET",
    headers: options.headers,
    body: options.body,
    onChunk: (chunk) => {
      text += chunk;
    },
  });
  const res = await streamed.response;
  return { status: res.status, text };
}

export async function httpGetJson<T>(
  url: string,
  headers: Record<string, string>,
): Promise<T> {
  const text = await httpGetText(url, {
    Accept: "application/json",
    ...headers,
  });
  return JSON.parse(text) as T;
}
