import { Capacitor, registerPlugin } from "@capacitor/core";

interface PhoneControlPlugin {
  bringToFront(): Promise<void>;
  status(): Promise<{ enabled: boolean }>;
  openSettings(): Promise<void>;
  dumpScreen(): Promise<{ text: string }>;
  tap(options: { x: number; y: number }): Promise<{ ok: boolean; message: string }>;
  swipe(options: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    duration?: number;
  }): Promise<{ ok: boolean; message: string }>;
  clickText(options: { text: string }): Promise<{ message: string }>;
  inputText(options: { text: string }): Promise<{ message: string }>;
  key(options: { name: string }): Promise<{ ok: boolean; message: string }>;
  openApp(options: { name: string }): Promise<{ message: string }>;
  listApps(): Promise<{ text: string }>;
  screenshot(): Promise<{ image: string }>;
}

const PhoneControl = registerPlugin<PhoneControlPlugin>("PhoneControl");

function ensureNative(): void {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("手机控制功能仅在 Android 应用中可用。");
  }
}

let phoneControlUsed = false;

export function markPhoneControlUsed(): void {
  phoneControlUsed = true;
}

export function consumePhoneControlUsed(): boolean {
  const used = phoneControlUsed;
  phoneControlUsed = false;
  return used;
}

export async function bringAppToFront(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await PhoneControl.bringToFront();
  } catch {
    // Ignore: the app is already in the foreground.
  }
}

export async function isPhoneControlEnabled(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const result = await PhoneControl.status();
    return result.enabled;
  } catch {
    return false;
  }
}

export async function openAccessibilitySettings(): Promise<void> {
  ensureNative();
  await PhoneControl.openSettings();
}

export async function phoneDumpScreen(): Promise<string> {
  ensureNative();
  const result = await PhoneControl.dumpScreen();
  return result.text;
}

export async function phoneTap(x: number, y: number): Promise<string> {
  ensureNative();
  const result = await PhoneControl.tap({ x, y });
  return result.message;
}

export async function phoneSwipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  duration = 300,
): Promise<string> {
  ensureNative();
  const result = await PhoneControl.swipe({ x1, y1, x2, y2, duration });
  return result.message;
}

export async function phoneClickText(text: string): Promise<string> {
  ensureNative();
  const result = await PhoneControl.clickText({ text });
  return result.message;
}

export async function phoneInputText(text: string): Promise<string> {
  ensureNative();
  const result = await PhoneControl.inputText({ text });
  return result.message;
}

export async function phoneKey(name: string): Promise<string> {
  ensureNative();
  const result = await PhoneControl.key({ name });
  return result.message;
}

export async function phoneOpenApp(name: string): Promise<string> {
  ensureNative();
  const result = await PhoneControl.openApp({ name });
  return result.message;
}

export async function phoneListApps(): Promise<string> {
  ensureNative();
  const result = await PhoneControl.listApps();
  return result.text;
}

export async function phoneScreenshotBase64(): Promise<string> {
  ensureNative();
  const result = await PhoneControl.screenshot();
  return result.image;
}
