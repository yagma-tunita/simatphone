import { Capacitor, registerPlugin } from "@capacitor/core";

interface NodeInfo {
  externalFilesDir: string;
  dataDir: string;
  started: boolean;
}

interface NodeBridgePlugin {
  start(options: { workspace: string }): Promise<void>;
  send(options: { channel: string; message: string }): Promise<void>;
  getInfo(): Promise<NodeInfo>;
  addListener(
    event: "nodeMessage",
    callback: (event: { channel: string; message: string }) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

const NodeBridge = registerPlugin<NodeBridgePlugin>("NodeBridge");

type StreamName = "stdout" | "stderr";

interface PendingCommand {
  resolve: (result: CommandResult) => void;
  stdout: string;
  stderr: string;
  onOutput?: (stream: StreamName, chunk: string) => void;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
  error?: string;
}

export interface RunCommandOptions {
  workspace: string;
  command: string;
  cwd?: string;
  timeoutMs?: number;
  onOutput?: (stream: StreamName, chunk: string) => void;
}

const MAX_CAPTURE_CHARS = 60000;

const pending = new Map<string, PendingCommand>();
let listenerRegistered = false;
let startPromise: Promise<void> | null = null;
let readyPromise: Promise<void> | null = null;
let readyResolve: (() => void) | null = null;
let nodeReady = false;
let nodeVersion = "";

function handleMessage(raw: string): void {
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  const type = message.type;
  if (type === "ready") {
    nodeReady = true;
    nodeVersion = typeof message.version === "string" ? message.version : "";
    readyResolve?.();
    return;
  }
  const id = typeof message.id === "string" ? message.id : null;
  if (!id) return;
  const entry = pending.get(id);
  if (!entry) return;
  if (type === "stdout" || type === "stderr") {
    const data = typeof message.data === "string" ? message.data : "";
    const key = type as StreamName;
    if (entry[key].length < MAX_CAPTURE_CHARS) {
      entry[key] += data.slice(0, MAX_CAPTURE_CHARS - entry[key].length);
    }
    entry.onOutput?.(key, data);
  } else if (type === "exit") {
    pending.delete(id);
    entry.resolve({
      code: typeof message.code === "number" ? message.code : 1,
      stdout: entry.stdout,
      stderr: entry.stderr,
      error: typeof message.error === "string" ? message.error : undefined,
    });
  }
}

async function ensureStarted(workspace: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("The shell runtime is only available in the Android app build.");
  }
  if (!listenerRegistered) {
    listenerRegistered = true;
    await NodeBridge.addListener("nodeMessage", (event) => {
      if (event.channel === "shell") handleMessage(event.message);
    });
  }
  if (!startPromise) {
    startPromise = NodeBridge.start({ workspace }).catch((error: unknown) => {
      startPromise = null;
      throw error instanceof Error ? error : new Error(String(error));
    });
  }
  await startPromise;
  if (nodeReady) return;
  if (!readyPromise) {
    const readySignal = new Promise<void>((resolve) => {
      readyResolve = resolve;
    });
    const timeout = new Promise<void>((_, reject) => {
      setTimeout(
        () => reject(new Error("The Node runtime did not become ready in time.")),
        15000,
      );
    });
    readyPromise = Promise.race([readySignal, timeout]).catch((error: unknown) => {
      readyPromise = null;
      readyResolve = null;
      throw error instanceof Error ? error : new Error(String(error));
    });
  }
  await readyPromise;
}

export async function getNodeInfo(): Promise<NodeInfo> {
  return NodeBridge.getInfo();
}

export async function getNodeVersion(workspace: string): Promise<string> {
  await ensureStarted(workspace);
  return nodeVersion;
}

function makeId(): string {
  return `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export async function runCommand(options: RunCommandOptions): Promise<CommandResult> {
  await ensureStarted(options.workspace);
  const id = makeId();
  const result = new Promise<CommandResult>((resolve) => {
    pending.set(id, {
      resolve,
      stdout: "",
      stderr: "",
      onOutput: options.onOutput,
    });
  });
  const timeoutMs = Math.max(
    1000,
    Math.min(options.timeoutMs ?? 30000, 120000),
  );
  await NodeBridge.send({
    channel: "shell",
    message: JSON.stringify({
      id,
      type: "exec",
      command: options.command,
      cwd: options.cwd || undefined,
      timeoutMs,
    }),
  }).catch((error: unknown) => {
    pending.delete(id);
    throw error instanceof Error ? error : new Error(String(error));
  });
  return result;
}
