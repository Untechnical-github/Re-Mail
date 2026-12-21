"use client";

// スクロールで隠すもの（タブバー・ナビゲーションバー・ブラウザのツールバー・ホーム画面のヘッダー）をこの端末にだけ保存し、
// 切り替えたら即時に全画面へ反映する（useUiVariant と同じ作り）
import { useSyncExternalStore } from "react";
import { SCROLL_HIDE_DEFAULTS, SCROLL_HIDE_KEYS, SCROLL_HIDE_STORAGE_KEYS, decodeScrollHide, encodeScrollHide, parseScrollHideValue, type ScrollHide, type ScrollHideKey } from "../lib/scrollHide";

const EVENT = "remail-scroll-hide-change";
const DEFAULT_CODE = encodeScrollHide(SCROLL_HIDE_DEFAULTS);

function read(): string {
  try {
    return encodeScrollHide(Object.fromEntries(SCROLL_HIDE_KEYS.map(k => [k, parseScrollHideValue(localStorage.getItem(SCROLL_HIDE_STORAGE_KEYS[k]), SCROLL_HIDE_DEFAULTS[k])])) as ScrollHide);
  } catch { return DEFAULT_CODE; }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useScrollHide(): [ScrollHide, (key: ScrollHideKey, on: boolean) => void] {
  const code = useSyncExternalStore(subscribe, read, () => DEFAULT_CODE);
  const set = (key: ScrollHideKey, on: boolean) => {
    try { localStorage.setItem(SCROLL_HIDE_STORAGE_KEYS[key], on ? "1" : "0"); } catch { /* 保存できない環境では切り替えだけ行う */ }
    window.dispatchEvent(new Event(EVENT));
  };
  return [decodeScrollHide(code), set];
}
