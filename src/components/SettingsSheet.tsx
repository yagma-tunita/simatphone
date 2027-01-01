"use client";

import { Check, Eye, EyeOff, FolderCog, KeyRound, Loader2, ShieldCheck, Smartphone, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchModels } from "@/lib/llm";
import {
  isPhoneControlEnabled,
  openAccessibilitySettings,
} from "@/lib/phone-control";
import { hasAllFilesAccess, requestAllFilesAccess } from "@/lib/storage-fs";
import { DEFAULT_SETTINGS, Settings } from "@/lib/types";

interface SettingsSheetProps {
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => void;
}

const DEEPSEEK_MODELS = [
  { id: "deepseek-v4-pro", label: "旗舰模型（最强推理与编程）" },
  { id: "deepseek-flash", label: "快速通用（支持工具调用）" },
  { id: "deepseek-chat", label: "通用对话（兼容别名）" },
  { id: "deepseek-reasoner", label: "深度思考（推理模式）" },
];

const inputClass =
  "w-full rounded-2xl border border-white/10 bg-black/30 px-4 py-3 text-[16px] text-zinc-100 outline-none transition-colors placeholder:text-zinc-600 focus:border-amber-400/60";

const labelClass = "mb-2 block text-[12.5px] font-medium text-zinc-400";

export default function SettingsSheet({ settings, onClose, onSave }: SettingsSheetProps) {
  const [draft, setDraft] = useState<Settings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState("");
  const [phoneEnabled, setPhoneEnabled] = useState(false);
  const [phoneChecked, setPhoneChecked] = useState(false);
  const [storageAccess, setStorageAccess] = useState(false);
  const [storageChecked, setStorageChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const enabled = await isPhoneControlEnabled();
      if (cancelled) return;
      setPhoneEnabled(enabled);
      setPhoneChecked(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await refresh();
    })();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      const access = await hasAllFilesAccess();
      if (cancelled) return;
      setStorageAccess(access);
      setStorageChecked(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await refresh();
    })();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const update = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const loadModels = async () => {
    setLoadingModels(true);
    setModelsError("");
    try {
      const ids = await fetchModels({
        ...draft,
        baseUrl: DEFAULT_SETTINGS.baseUrl,
      });
      setModels(ids);
      if (ids.length === 0) setModelsError("接口没有返回可用模型");
    } catch (error) {
      setModelsError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingModels(false);
    }
  };

  const save = () => {
    const cleaned: Settings = {
      apiKey: draft.apiKey.trim(),
      baseUrl: DEFAULT_SETTINGS.baseUrl,
      model: draft.model.trim() || DEFAULT_SETTINGS.model,
      workspace: DEFAULT_SETTINGS.workspace,
      maxSteps: DEFAULT_SETTINGS.maxSteps,
    };
    onSave(cleaned);
  };

  const allModels = [...new Set([...DEEPSEEK_MODELS.map((item) => item.id), ...models])];

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭设置"
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="sheet-up relative flex max-h-[92dvh] flex-col rounded-t-[28px] border-t border-white/10 bg-[#101014] shadow-2xl">
        <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-white/15" />
        <div className="flex items-center justify-between px-5 pt-3 pb-2">
          <h2 className="text-[17px] font-semibold">设置</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="press flex h-9 w-9 items-center justify-center rounded-full text-zinc-400 active:bg-white/10"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <div>
            <label className={labelClass}>DeepSeek API 密钥</label>
            <div className="flex items-center rounded-2xl border border-white/10 bg-black/30 px-4 transition-colors focus-within:border-amber-400/60">
              <KeyRound size={16} className="mr-2.5 shrink-0 text-zinc-500" />
              <input
                type={showKey ? "text" : "password"}
                value={draft.apiKey}
                onChange={(event) => update("apiKey", event.target.value)}
                placeholder="sk-…"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent py-3 text-[16px] text-zinc-100 outline-none placeholder:text-zinc-600"
              />
              <button
                type="button"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? "隐藏密钥" : "显示密钥"}
                className="p-1.5 text-zinc-500"
              >
                {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <p className="mt-2 text-[11.5px] leading-relaxed text-zinc-500">
              密钥只保存在本机。请求直连 DeepSeek 官方接口（api.deepseek.com），
              在 platform.deepseek.com 创建密钥。
            </p>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="text-[12.5px] font-medium text-zinc-400">模型</label>
              <button
                type="button"
                onClick={loadModels}
                disabled={loadingModels || !draft.apiKey.trim()}
                className="press flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-1.5 text-[12px] font-medium text-amber-200 disabled:opacity-40"
              >
                {loadingModels ? <Loader2 size={13} className="animate-spin" /> : null}
                从 DeepSeek 加载
              </button>
            </div>
            <div className="space-y-2">
              {allModels.map((id) => {
                const preset = DEEPSEEK_MODELS.find((item) => item.id === id);
                const selected = id === draft.model;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => update("model", id)}
                    className={`press flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors ${
                      selected
                        ? "border-amber-400/40 bg-amber-400/[0.1]"
                        : "border-white/10 bg-black/30 active:bg-white/[0.05]"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        selected
                          ? "border-amber-400 bg-amber-400 text-zinc-950"
                          : "border-white/20"
                      }`}
                    >
                      {selected ? <Check size={13} strokeWidth={3} /> : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[13.5px] text-zinc-100">{id}</span>
                      <span className="mt-0.5 block text-[11.5px] text-zinc-500">
                        {preset ? preset.label : "DeepSeek 接口返回的模型"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {modelsError ? (
              <p className="mt-2 text-[11.5px] break-words text-red-400">{modelsError}</p>
            ) : null}
            {!DEEPSEEK_MODELS.some((item) => item.id === draft.model) && (
              <input
                type="text"
                value={draft.model}
                onChange={(event) => update("model", event.target.value)}
                placeholder="或手动填写模型名"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className={`${inputClass} mt-2 font-mono text-[14.5px]`}
              />
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/10 text-amber-300">
                <Smartphone size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium text-zinc-100">手机控制（无障碍）</p>
                <p className="mt-0.5 text-[11.5px] text-zinc-500">
                  {phoneChecked && phoneEnabled
                    ? "已开启：可以读取屏幕、点击、滑动、输入文字、打开应用"
                    : phoneChecked
                      ? "未开启：开启后助手才能操作手机上的其他应用"
                      : "正在检查状态…"}
                </p>
              </div>
              {phoneChecked && phoneEnabled ? (
                <ShieldCheck size={20} className="shrink-0 text-emerald-400" />
              ) : null}
            </div>
            {!(phoneChecked && phoneEnabled) && (
              <button
                type="button"
                onClick={() => {
                  openAccessibilitySettings().catch(() => {});
                }}
                className="press mt-3 w-full rounded-xl border border-amber-400/30 bg-amber-400/10 py-2.5 text-[13px] font-medium text-amber-200"
              >
                去系统设置开启「simatphone 手机控制」
              </button>
            )}
            {!(phoneChecked && phoneEnabled) && (
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                在无障碍列表里找到「simatphone 手机控制」并打开即可；小米手机还需要允许
                “受限制的设置”弹窗确认。
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-white/10 bg-black/30 p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-400/10 text-emerald-300">
                <FolderCog size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-medium text-zinc-100">文件访问（所有文件）</p>
                <p className="mt-0.5 text-[11.5px] text-zinc-500">
                  {storageChecked && storageAccess
                    ? "已授权：助手可读取/写入 /storage/emulated/0 下的任意文件夹（如文档、下载）"
                    : storageChecked
                      ? "未授权：授权后助手才能访问工作区以外的文件夹"
                      : "正在检查状态…"}
                </p>
              </div>
              {storageChecked && storageAccess ? (
                <ShieldCheck size={20} className="shrink-0 text-emerald-400" />
              ) : null}
            </div>
            {!(storageChecked && storageAccess) && (
              <button
                type="button"
                onClick={() => {
                  requestAllFilesAccess().catch(() => {});
                }}
                className="press mt-3 w-full rounded-xl border border-emerald-400/30 bg-emerald-400/10 py-2.5 text-[13px] font-medium text-emerald-200"
              >
                去授权「所有文件访问」
              </button>
            )}
            {!(storageChecked && storageAccess) && (
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-600">
                在系统设置里找到「simatphone」并开启“允许管理所有文件”；开启后助手用
                list_external_dir / read_external_file / write_external_file 等工具访问其它文件夹。
              </p>
            )}
          </div>
        </div>

        <div className="flex gap-3 border-t border-white/5 px-5 pt-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="press flex-1 rounded-2xl border border-white/10 py-3 text-[15px] text-zinc-300 active:bg-white/5"
          >
            取消
          </button>
          <button
            type="button"
            onClick={save}
            className="brand-gradient press flex-1 rounded-2xl py-3 text-[15px] font-semibold text-zinc-950 shadow-[0_4px_16px_rgba(245,158,11,0.25)]"
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
