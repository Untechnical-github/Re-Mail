// Google の Picker（ドライブのファイルを選ぶ画面）を開く（ブラウザでだけ使う。README §14.4。2027-01-01 本人指示）。
// Picker のスクリプト（apis.google.com）は「ドライブから添付」を押したときに初めて読み込む（最初の表示を遅らせない・押さない人は Google に通信しない）。
// API キー・アクセストークンは /api/drive が毎回渡す（no-store）。ここでもどこにも保存せず、ログにも出さない
import type { PickedDriveFile } from "./driveAttach";
import { DRIVE_PICK_MAX } from "./driveAttach";

// Picker の型（使う分だけ。依存を足さないため自分で書く）
type PickerDoc = { id?: unknown; name?: unknown; mimeType?: unknown; sizeBytes?: unknown; url?: unknown };
type PickerData = { action?: string; docs?: PickerDoc[] };
type PickerBuilder = {
  setAppId(v: string): PickerBuilder;
  setOAuthToken(v: string): PickerBuilder;
  setDeveloperKey(v: string): PickerBuilder;
  addView(v: unknown): PickerBuilder;
  enableFeature(v: unknown): PickerBuilder;
  setMaxItems(v: number): PickerBuilder;
  setLocale(v: string): PickerBuilder;
  setCallback(cb: (data: PickerData) => void): PickerBuilder;
  build(): { setVisible(v: boolean): void; dispose?: () => void };
};
type PickerNs = {
  PickerBuilder: new () => PickerBuilder;
  DocsView: new (viewId?: unknown) => { setIncludeFolders(v: boolean): unknown; setSelectFolderEnabled(v: boolean): unknown };
  ViewId: { DOCS: unknown };
  Feature: { MULTISELECT_ENABLED: unknown };
  Action: { PICKED: string; CANCEL: string; LOADED?: string; ERROR?: string };
};
type PickerWindow = Window & { gapi?: { load(name: string, opts: { callback: () => void; onerror: () => void }): void }; google?: { picker?: PickerNs } };

// Picker を開いてから読み込み完了（LOADED）が来るまでの上限。API キーが無効なときは Picker がエラー画面を出すだけでコールバックが来ないため、これで失敗と判定する
export const PICKER_LOAD_TIMEOUT_MS = 10_000;
const SCRIPT_URL = "https://apis.google.com/js/api.js";
let loading: Promise<PickerNs> | null = null;

function loadPicker(): Promise<PickerNs> {
  const w = window as PickerWindow;
  if (w.google?.picker) return Promise.resolve(w.google.picker);
  if (loading) return loading;
  loading = new Promise<PickerNs>((resolve, reject) => {
    const withGapi = () => {
      if (!w.gapi) { reject(new Error("gapi")); return; }
      w.gapi.load("picker", {
        callback: () => (w.google?.picker ? resolve(w.google.picker) : reject(new Error("picker"))),
        onerror: () => reject(new Error("picker")),
      });
    };
    if (w.gapi) { withGapi(); return; }
    const s = document.createElement("script");
    s.src = SCRIPT_URL;
    s.async = true;
    s.onload = withGapi;
    s.onerror = () => { s.remove(); reject(new Error("script")); };
    document.head.appendChild(s);
  }).catch((e: unknown) => { loading = null; throw e; });
  return loading;
}

const pickedFile = (d: PickerDoc): PickedDriveFile | null => {
  if (typeof d.id !== "string" || typeof d.name !== "string") return null;
  const size = Number(d.sizeBytes);
  return {
    id: d.id, name: d.name, mimeType: typeof d.mimeType === "string" ? d.mimeType : "",
    ...(d.sizeBytes !== undefined && Number.isFinite(size) ? { sizeBytes: size } : {}),
    ...(typeof d.url === "string" ? { url: d.url } : {}),
  };
};

// Picker を開き、選んだファイルを返す（閉じたら空）。読み込めなければ例外（Picker 自身のエラーも、画面を閉じてから例外にする）
export async function pickDriveFiles(opts: { apiKey: string; appId: string; token: string }): Promise<PickedDriveFile[]> {
  const picker = await loadPicker();
  return new Promise<PickedDriveFile[]>((resolve, reject) => {
    let built: { setVisible(v: boolean): unknown; dispose?: () => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stopTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const fail = () => {
      stopTimer();
      try { built?.setVisible(false); built?.dispose?.(); } catch { /* 閉じるのに失敗しても失敗の通知は出す */ }
      reject(new Error("picker"));
    };
    const view = new picker.DocsView(picker.ViewId.DOCS);
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(false);
    built = new picker.PickerBuilder()
      .setAppId(opts.appId)
      .setOAuthToken(opts.token)
      .setDeveloperKey(opts.apiKey)
      .addView(view)
      .enableFeature(picker.Feature.MULTISELECT_ENABLED)
      .setMaxItems(DRIVE_PICK_MAX)
      .setLocale("ja")
      .setCallback((data) => {
        if (data.action !== picker.Action.ERROR) stopTimer(); // 何か返ってきたら読み込めている（LOADED 以降は何分選んでいても閉じない）
        if (data.action === picker.Action.PICKED) resolve((data.docs || []).map(pickedFile).filter((f): f is PickedDriveFile => !!f));
        else if (data.action === picker.Action.CANCEL) resolve([]);
        else if (data.action === (picker.Action.ERROR ?? "error")) fail();
      })
      .build();
    timer = setTimeout(fail, PICKER_LOAD_TIMEOUT_MS);
    built.setVisible(true);
  });
}
