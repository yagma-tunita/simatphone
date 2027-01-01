import { Preferences } from "@capacitor/preferences";
import { DEFAULT_SETTINGS, Settings, Session } from "./types";

const SETTINGS_KEY = "openandroid.settings.v1";
const SESSIONS_KEY = "openandroid.sessions.v1";

export async function loadSettings(): Promise<Settings> {
  try {
    const { value } = await Preferences.get({ key: SETTINGS_KEY });
    if (!value) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(value) as Partial<Settings>;
    const merged = { ...DEFAULT_SETTINGS, ...parsed };
    merged.baseUrl = DEFAULT_SETTINGS.baseUrl;
    const kept = merged.model.trim();
    if (kept !== "deepseek-v4-pro" && kept !== "deepseek-reasoner") {
      merged.model = DEFAULT_SETTINGS.model;
    }
    if (!merged.workspace.trim()) merged.workspace = DEFAULT_SETTINGS.workspace;
    merged.maxSteps = DEFAULT_SETTINGS.maxSteps;
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: Settings): Promise<void> {
  await Preferences.set({ key: SETTINGS_KEY, value: JSON.stringify(settings) });
}

export async function loadSessions(): Promise<Session[]> {
  try {
    const { value } = await Preferences.get({ key: SESSIONS_KEY });
    if (!value) return [];
    const parsed = JSON.parse(value) as Session[];
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

export async function saveSessions(sessions: Session[]): Promise<void> {
  await Preferences.set({
    key: SESSIONS_KEY,
    value: JSON.stringify(sessions),
  });
}

export async function clearSessions(): Promise<void> {
  await Preferences.remove({ key: SESSIONS_KEY });
}
