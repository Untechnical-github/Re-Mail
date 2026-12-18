"use client";

// 左の画面の横幅をこの端末にだけ保存し、変えたら即時に全画面へ反映する（lib/paneWidth.ts）
import { useSyncExternalStore } from "react";
import { clampPaneWidth, PANE_WIDTH_DEFAULT, PANE_WIDTH_KEYS, parsePaneWidth, type PaneKind } from "../lib/paneWidth";

const EVENT = "remail-pane-width-change";

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function usePaneWidth(kind: PaneKind): [number, (w: number) => void] {
  const key = PANE_WIDTH_KEYS[kind];
  const width = useSyncExternalStore(
    subscribe,
    () => { try { return parsePaneWidth(localStorage.getItem(key)); } catch { return PANE_WIDTH_DEFAULT; } },
    () => PANE_WIDTH_DEFAULT,
  );
  const setWidth = (w: number) => {
    try { localStorage.setItem(key, String(clampPaneWidth(w))); } catch { /* 保存できない環境では今の表示だけ変える */ }
    window.dispatchEvent(new Event(EVENT));
  };
  return [width, setWidth];
}
