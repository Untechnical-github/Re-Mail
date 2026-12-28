// 設定の保存（ピン留め・名前変更・グループ・フィルターのチャットの設定、共通設定、アカウント設定）。
// useMailApp.ts から分けた（動きは変えない）。保存はアカウントごとの D1 の置き場所に、失敗したら自動で送り直す（configSaveQueue.ts）
import { normalizeUndoSeconds } from "../lib/sendUndo";
import { fetchUntilLoaded, loadFailed } from "../lib/loadRetry";
import { useState, useEffect, useMemo, useRef, type Dispatch, type SetStateAction, type MutableRefObject } from "react";
import type { useSession } from "next-auth/react";
import type { ChatConfig } from "../types/mail";
import { LocalKey, RoomKeyStr, asLocalKey, encodeRoomKey, decodeRoomKey } from "../lib/roomKey";
import type { UiPrefs } from "../lib/uiPrefs";
import { sanitizeSyncedSettings, sanitizeAccountSettings, commonMailSettingsToMigrate, pickCommonMailSettings, pickCommonSettings, syncedSettingsKey, type SyncedSettings, type AccountSettings, type CommonMailSettings } from "../lib/syncedSettings";
import { isAbolishedGroupChat } from "../lib/filterMatch";
import type { CustomTab, HideableTab } from "../lib/customTabs";
import { chatConfigSaveName } from "../lib/configName";
import { normalizeFilterAction, legacyPinsToStar, type LegacyMessagePin } from "../lib/starred";
import { logError, logWarn } from "../lib/safeLog";
import { createSaveQueue, type SaveQueue } from "../lib/configSaveQueue";

const CONFIG_SAVE_FAILED = "設定を保存できませんでした";
const CONFIG_SAVE_RETRYING = "設定を保存できませんでした";
const SYNCED_SETTINGS_KEY = "__synced_settings__";
const ACCOUNT_SETTINGS_KEY_PREFIX = "__account_settings__:";

// /api/config が返す chat_configs の行
type D1ConfigRow = {
  chat_id: string;
  account_email: string | null;
  custom_name: string | null;
  is_pinned: number | null;
};

type SetState<T> = Dispatch<SetStateAction<T>>;
export type UseConfigsParams = {
  session: ReturnType<typeof useSession>["data"];
  showErrorToast: (message: string, onRetry?: () => void) => void;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
  setChatConfigs: SetState<Record<RoomKeyStr, ChatConfig>>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  accountSettings: Record<string, AccountSettings>;
  setAccountSettings: SetState<Record<string, AccountSettings>>;
  setAccountSettingsLoaded: SetState<boolean>;
  // Re:Mail 独自の表示の設定（共通設定。app/lib/uiPrefs.ts）
  uiPrefs: UiPrefs;
  setUiPrefs: SetState<UiPrefs>;
  // 「タブを編集」で足したタブ（共通設定。app/lib/customTabs.ts）と、D1 から読み終えたか
  customTabs: CustomTab[];
  setCustomTabs: SetState<CustomTab[]>;
  setCustomTabsLoaded: SetState<boolean>;
  // 非表示にしたスター付き・重要タブ（共通設定）
  hiddenTabs: HideableTab[];
  setHiddenTabs: SetState<HideableTab[]>;
  // 送信取り消しの秒数（共通設定。0＝オフ）
  sendUndoSeconds: number;
  setSendUndoSeconds: SetState<number>;
  // アカウント設定から移した共通設定（外部の画像・下書き・既読・宛先の表示・場所の表示。2026-12-17）
  commonMailSettings: CommonMailSettings;
  setCommonMailSettings: SetState<CommonMailSettings>;
};

export function useConfigs({
  session, showErrorToast, selectedSender, setSelectedSender, setChatConfigs, chatConfigsRef, accountSettings, setAccountSettings, setAccountSettingsLoaded, uiPrefs, setUiPrefs, customTabs, setCustomTabs, setCustomTabsLoaded, hiddenTabs, setHiddenTabs, sendUndoSeconds, setSendUndoSeconds, commonMailSettings, setCommonMailSettings,
}: UseConfigsParams) {
  // 設定の保存は、失敗したら自動で送り直す（中身は app/lib/configSaveQueue.ts）。同じ行への保存は新しい値だけを送る。
  // 送り直してもだめなら、画面の表示はもう変わっているので、保存されていないこと（再読み込みで元に戻ること）を伝える（絶対ルール3）
  const saveQueueRef = useRef<SaveQueue | null>(null);
  const getSaveQueue = (): SaveQueue => {
    if (!saveQueueRef.current) {
      saveQueueRef.current = createSaveQueue({
        // 自動で送り直している間の「再試行」は待たずに今すぐ送り直す。あきらめたあとの「再試行」はその値をもう一度保存する
        onRetrying: () => showErrorToast(CONFIG_SAVE_RETRYING, () => saveQueueRef.current?.flush()),
        onGaveUp: (key, retry) => showErrorToast(key === SYNCED_SETTINGS_KEY || key.startsWith(ACCOUNT_SETTINGS_KEY_PREFIX)
          ? "設定をほかの端末と同期できませんでした"
          : CONFIG_SAVE_FAILED, retry),
      });
    }
    return saveQueueRef.current;
  };
  // 失敗した保存を送るときのステータスをログに残す（ステータスだけ。中身は出さない）
  const sendConfigRequest = async (op: string, input: string, init?: RequestInit): Promise<Response> => {
    try {
      const res = await fetch(input, init);
      if (!res.ok) logWarn(op, { status: res.status });
      return res;
    } catch (e) {
      logError(op, {}, e);
      throw e;
    }
  };
  useEffect(() => {
    // 通信が戻ったら、待たずに送り直す
    const onOnline = () => saveQueueRef.current?.flush();
    // まだ保存できていない設定があるときは、ページを閉じる前に確かめる（閉じると変更が消えるため）
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!saveQueueRef.current?.hasPending()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  // ピン留め・名前変更・グループ・フィルターなどの設定を、そのアカウントの置き場所に保存する
  const saveConfigRow = async (row: { chat_id: string; account_email: string; custom_name: string; is_pinned?: boolean }) => {
    const body = JSON.stringify(row);
    await getSaveQueue().save(encodeRoomKey(row.account_email, asLocalKey(row.chat_id)), () =>
      sendConfigRequest("config.save", "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  };

  // 読めなかったときの「再試行」：読み直して、読めた共通設定を画面に反映する（最初の読み込みと同じ。useMailSync.ts）
  const retryLoad = () => {
    void loadD1Configs().then(({ globalSettings }) => {
      if (!globalSettings) return;
      applySyncedSettings(globalSettings);
      savedSyncedKeyRef.current = syncedSettingsKey(pickCommonSettings(globalSettings));
    });
  };
  const loadD1Configs = async (): Promise<{ globalSettings: SyncedSettings | null; formatted: Record<RoomKeyStr, ChatConfig> }> => {
    let globalSettings: SyncedSettings | null = null;
    let loadedAccountSettings: Record<string, AccountSettings> | null = null;
    const formatted: Record<RoomKeyStr, ChatConfig> = {} as Record<RoomKeyStr, ChatConfig>;
    // 以前のメッセージのピン留めの行（roomId を持つ行）。スターへ変換して、変換できた分だけ D1 から消す（下の migrateMessagePins）
    const legacyMessageRows: D1ConfigRow[] = [];
    const abolishedGroupChats: { stateKey: RoomKeyStr; chatId: string; account: string }[] = [];
    try {
      // 読めるまで少しあけて取り直す（lib/loadRetry.ts。通信できなければ null＝下の catch）
      const res = await fetchUntilLoaded(() => fetch("/api/config"));
      if (!res) throw new Error("offline");
      if (res.ok) {
        const data = await res.json();
        loadedAccountSettings = {};
        if (data.accountSettings && typeof data.accountSettings === "object") {
          for (const [acc, v] of Object.entries(data.accountSettings as Record<string, unknown>)) loadedAccountSettings[acc] = sanitizeAccountSettings(v);
        }
        (data.configs as D1ConfigRow[] | undefined)?.forEach((c) => {
          if (c.chat_id === "__GLOBAL_SETTINGS__" && c.custom_name) {
            try { globalSettings = sanitizeSyncedSettings(JSON.parse(c.custom_name)); } catch { /* 壊れた設定は無視して既定値を使う */ } return;
          }
          let customNameVal = c.custom_name || undefined;
          let roomIdVal = undefined;
          let isGroupVal = undefined;
          let groupMembersVal = undefined;
          let groupMemberAddressesVal = undefined;
          let autoGroupVal = undefined;
          let createdNameVal: string | undefined = undefined;
          let filterCriteriaVal = undefined;
          let filterActionVal = undefined;
          let filterContinuousVal = undefined;
          let filterDestinationVal = undefined;
          let filterCreatedAtVal = undefined;
          let filterLastAppliedAtVal = undefined;
          let filterArchiveRoomVal = undefined;
          if (customNameVal && customNameVal.startsWith('{')) {
            try {
              const parsed = JSON.parse(customNameVal);
              customNameVal = parsed.name; roomIdVal = parsed.roomId;
              createdNameVal = typeof parsed.createdName === "string" && parsed.createdName ? parsed.createdName : undefined;
              // 以前の永続読み込み（forceFetch・ids）と、フィルターチャットの filterIncludeExisting は廃止したので読まない（次に保存したときに消える）
              // 受信専用・送信専用のモード（groupMode）は廃止したので読まない（通常のグループにする）
              isGroupVal = parsed.isGroup; groupMembersVal = parsed.groupMembers; autoGroupVal = parsed.autoGroup === true ? true : undefined;
              // 非表示は廃止したので、その値は読まない（README §13.10）
              groupMemberAddressesVal = parsed.groupMemberAddresses;
              filterCriteriaVal = parsed.filterCriteria;
              // 以前の「ピン留め」の継続フィルターは「スターを付ける」として読む（starred.ts の normalizeFilterAction）
              filterActionVal = normalizeFilterAction(parsed.filterAction); filterContinuousVal = parsed.filterContinuous; filterDestinationVal = parsed.filterDestination;
              filterCreatedAtVal = parsed.filterCreatedAt; filterLastAppliedAtVal = parsed.filterLastAppliedAt;
              // チャットのアーカイブの継続ルールの対象（ローカルキー）。文字列のときだけ使う
              filterArchiveRoomVal = typeof parsed.filterArchiveRoom === "string" && parsed.filterArchiveRoom ? parsed.filterArchiveRoom : undefined;
            } catch { /* 壊れた保存データは無視する */ }
          }
          // roomIdの有無で、room単位の設定かメッセージ単位の設定かを振り分ける
          // （メッセージ単位はGmailメッセージIDそのものがchat_idに入っており、roomIdフィールドで
          // どのroomに属するかを示す。room単位の行にはroomIdは存在しない）。
          // stateのキーは常にencodeRoomKey済みの複合roomKeyに揃える（D1のaccount_email列 + chat_id列）
          const stateKey = encodeRoomKey(c.account_email || session?.user?.email || "", c.chat_id as LocalKey);
          if (roomIdVal !== undefined) {
            // メッセージのピン留めは廃止した（スターに一本化）。画面には入れない
            legacyMessageRows.push(c);
          } else {
            const cfg: ChatConfig = { customName: customNameVal, createdName: createdNameVal, isPinned: c.is_pinned === 1, isGroup: isGroupVal, groupMembers: groupMembersVal, groupMemberAddresses: groupMemberAddressesVal, autoGroup: autoGroupVal, filterCriteria: filterCriteriaVal, filterAction: filterActionVal, filterContinuous: filterContinuousVal, filterDestination: filterDestinationVal, filterCreatedAt: filterCreatedAtVal, filterLastAppliedAt: filterLastAppliedAtVal, filterArchiveRoom: filterArchiveRoomVal };
            // 廃止したグループチャット（手動・自動のグループと、以前のフィルターチャット）は一覧に出さず、D1 の行も消す。中身のメールは個人チャットに残る。
            // 消せなくても一覧には出さず、次回の読み込みで再度消す
            if (isAbolishedGroupChat(cfg)) abolishedGroupChats.push({ stateKey, chatId: c.chat_id, account: c.account_email || session?.user?.email || "" });
            else formatted[stateKey] = cfg;
          }
        });
        setChatConfigs(formatted);
        removeAbolishedGroupChats(abolishedGroupChats);
        void migrateMessagePins(legacyMessageRows);
      }
      else {
        logWarn("config.load", { status: res.status });
        showErrorToast(loadFailed("設定"), retryLoad);
      }
    } catch (e) {
      logError("config.load", {}, e);
      showErrorToast(loadFailed("設定"), retryLoad);
    }
    // 共通設定へ移した項目（2026-12-17）は、以前のアカウント設定から移行する（メインアカウントの値を優先）。
    // 共通設定に既にある項目は上書きしない。移行した分は、このあとの共通設定の保存で D1 に書かれる
    if (loadedAccountSettings) {
      const order = [session?.user?.email || "", ...Object.keys(loadedAccountSettings)].filter(Boolean);
      const migrate = commonMailSettingsToMigrate(globalSettings, loadedAccountSettings, order);
      if (Object.keys(migrate).length > 0) setCommonMailSettings(prev => ({ ...migrate, ...prev }));
      setAccountSettings(loadedAccountSettings);
    }
    // 読めたときだけ「読み終えた」にする（読めなかったら、オフにしているかもしれないので Gmail の下書きとの同期を始めない）
    if (loadedAccountSettings) setAccountSettingsLoaded(true);
    return { globalSettings, formatted };
  };

  // 共通設定（どのアカウントでログインしても同じ。名前と型は app/lib/syncedSettings.ts の COMMON_SETTING_KEYS）。
  // 新しい共通設定を足すときは、ここと下の applySyncedSettings にも足す。アカウントごとの設定は accountSettings に持つ
  const syncedSettings: SyncedSettings = useMemo(() => ({
    uiPrefs,
    customTabs,
    hiddenTabs,
    sendUndoSeconds,
    ...commonMailSettings,
  }), [uiPrefs, customTabs, hiddenTabs, sendUndoSeconds, commonMailSettings]);
  // D1 から読んだ設定を画面に反映する（D1 に無い設定は、この端末の今の値のまま）
  const applySyncedSettings = (s: SyncedSettings) => {
    if (s.uiPrefs !== undefined) setUiPrefs(s.uiPrefs);
    if (s.customTabs !== undefined) setCustomTabs(s.customTabs);
    if (s.hiddenTabs !== undefined) setHiddenTabs(s.hiddenTabs);
    if (s.sendUndoSeconds !== undefined) setSendUndoSeconds(normalizeUndoSeconds(s.sendUndoSeconds));
    // 移行した分（loadD1Configs で入れた値）は、共通設定に無い項目だけ残す
    setCommonMailSettings(prev => ({ ...prev, ...pickCommonMailSettings(s) }));
    // 読み終えた（D1 に無ければタブは無い）。これより前は、保存してあるタブが消えたと判断しない
    setCustomTabsLoaded(true);
  };
  // D1 から読み終えるまでは保存しない（読む前のこの端末の値で、ほかの端末で変えた設定を上書きしないため）
  const [syncedSettingsReady, setSyncedSettingsReady] = useState(false);
  // 最後に D1 にあると分かっている設定。今の値と違うときだけ保存する
  const savedSyncedKeyRef = useRef("");
  useEffect(() => {
    if (!syncedSettingsReady) return;
    const key = syncedSettingsKey(syncedSettings);
    if (key === savedSyncedKeyRef.current) return;
    // 続けて切り替えたときに何度も保存しないよう、少し待ってからまとめて保存する
    // 失敗したら、ほかの設定と同じく自動で送り直す
    const body = JSON.stringify({ global_settings: syncedSettings });
    const timer = setTimeout(() => {
      void getSaveQueue().save(SYNCED_SETTINGS_KEY, async () => {
        const res = await sendConfigRequest("config.saveSynced", "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body });
        if (res.ok) savedSyncedKeyRef.current = key;
        return res;
      });
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- getSaveQueue は ref から同じキューを返すだけで、描画ごとに作り直されるため入れると毎回保存が走る
  }, [syncedSettings, syncedSettingsReady]);

  // アカウント設定の変えた分を、そのアカウントの置き場所に保存する（失敗したら自動で送り直す）
  function saveAccountSettingRow(account: string, updates: AccountSettings) {
    const body = JSON.stringify({ account_settings: updates, account_email: account });
    void getSaveQueue().save(`${ACCOUNT_SETTINGS_KEY_PREFIX}${account}`, () =>
      sendConfigRequest("config.saveAccount", "/api/config", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
  }
  // アカウント設定を1つ変えて、そのアカウントの置き場所に保存する（失敗したら自動で送り直す）
  const setAccountSetting = (account: string, updates: AccountSettings) => {
    if (!account) return;
    setAccountSettings(prev => ({ ...prev, [account]: { ...prev[account], ...updates } }));
    saveAccountSettingRow(account, updates);
  };
  // 外部の画像を押さずに読み込むか（共通設定。全アカウント同じ）
  const alwaysLoadImagesFor = (_account?: string): boolean => !!commonMailSettings.alwaysLoadImages && !commonMailSettings.neverLoadImages;
  // 外部の画像を一切読み込まないか（オンなら「画像を表示」も出さない）
  const neverLoadImagesFor = (_account?: string): boolean => !!commonMailSettings.neverLoadImages;
  // 共通設定へ移した項目を1つ変える（保存は共通設定の保存に乗る）
  const setCommonMailSetting = (updates: CommonMailSettings) => setCommonMailSettings(prev => ({ ...prev, ...updates }));

  // targetId は常に「D1のchat_id列にそのまま入る生のローカルキー」（相手名やgroup:xxxx等）を渡してもらい、
  // accountEmail は別引数で明示的に渡す（フェーズ2〜4で実際の複数アカウントが導入されるまでは、
  // 呼び出し側は常に自分自身のアカウント=session.user.emailを渡す）。
  // state（chatConfigs）上のキーだけ、ここでencodeRoomKeyして複合化する
  // （groupedEmails・selectedSenderと同じ複合roomKey空間に揃えるため。D1のchat_id自体は生のまま）
  const updateChatConfig = async (targetId: LocalKey, updates: Partial<ChatConfig>, accountEmail: string) => {
    const stateKey = encodeRoomKey(accountEmail, targetId);
    const nextConfig = { ...chatConfigsRef.current[stateKey], ...updates };
    setChatConfigs(prev => ({ ...prev, [stateKey]: nextConfig }));
    // 保存する形は app/lib/configName.ts（永続読み込みの値は書かない）
    const nameToSave = chatConfigSaveName(nextConfig, Date.now());
    await saveConfigRow({ chat_id: targetId, account_email: accountEmail, custom_name: nameToSave, is_pinned: nextConfig.isPinned });
  };

  // 以前のメッセージのピン留め（D1 の roomId を持つ行）を、読み込み時に Gmail のスターへ移す（README §8.3・§13.10）。
  // 付いていた行（is_pinned）をアカウントごとにスターを付け、**付けられた分だけ** D1 の行を消す。付けられなかった分は行を残して次の読み込みで試す。
  // Gmail に無いメール（404・400）は付けようがないので行だけ消す。付いていない行（ピン留めを外したあとの残り）は消すだけ。
  // 移したあとはメッセージのピン留めを D1 に保存しない
  async function migrateMessagePins(rows: D1ConfigRow[]) {
    if (rows.length === 0) return;
    const myEmail = session?.user?.email || "";
    const dropRow = (account: string, chatId: string) => {
      const url = `/api/config?chat_id=${encodeURIComponent(chatId)}&account_email=${encodeURIComponent(account)}`;
      return sendConfigRequest("config.deleteLegacyMessagePin", url, { method: "DELETE" }).catch(() => { /* 次回の読み込みで再度 */ });
    };
    const star = async (account: string, ids: string[]): Promise<number | null> => {
      try {
        const res = await sendConfigRequest("config.migratePins", "/api/emails", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "markStar", accountEmail: account, ids, starred: true }),
        });
        return res.status;
      } catch { return null; }
    };
    const pins = legacyPinsToStar(rows, myEmail);
    const pinnedKeys = new Set(pins.map(p => `${p.account.toLowerCase()}|${p.messageId}`));
    // ピン留めが付いていない行は、消すだけ
    for (const r of rows) {
      const account = r.account_email || myEmail;
      if (!pinnedKeys.has(`${account.toLowerCase()}|${r.chat_id}`)) void dropRow(account, r.chat_id);
    }
    const byAccount = new Map<string, LegacyMessagePin[]>();
    for (const p of pins) byAccount.set(p.account, [...(byAccount.get(p.account) || []), p]);
    for (const [account, list] of byAccount) {
      for (let i = 0; i < list.length; i += 50) {
        const chunk = list.slice(i, i + 50);
        const status = await star(account, chunk.map(p => p.messageId));
        if (status !== null && status >= 200 && status < 300) { for (const p of chunk) await dropRow(account, p.messageId); continue; }
        // まとめて失敗したときは、1通ずつ試して、付けられたもの・Gmail に無いものだけを消す（1通のせいでほかが残り続けないように）
        if (status === 401 || status === 429 || status === null || status >= 500) continue;
        for (const p of chunk) {
          const one = await star(account, [p.messageId]);
          if (one !== null && ((one >= 200 && one < 300) || one === 400 || one === 404)) await dropRow(account, p.messageId);
        }
      }
    }
  }

  // 廃止したグループチャットの行を D1 から消す（読み込み時。state には最初から入れない）。開いていたら閉じる。
  // 失敗しても一覧には出ないので知らせず、次回の読み込みで再度消す（送り直しのキューは使わない。失敗のトーストが「元に戻る」と誤って伝えるため）
  function removeAbolishedGroupChats(rows: { stateKey: RoomKeyStr; chatId: string; account: string }[]) {
    if (rows.length === 0) return;
    const keys = new Set<string>(rows.map(r => r.stateKey));
    setSelectedSender(prev => (prev && keys.has(prev) ? null : prev));
    try {
      if (keys.has(localStorage.getItem("remail_selected_sender") || "")) {
        localStorage.removeItem("remail_selected_sender");
        localStorage.removeItem("remail_scroll_main");
      }
    } catch { /* 使えない環境では何も残っていない */ }
    rows.forEach(r => {
      const url = `/api/config?chat_id=${encodeURIComponent(r.chatId)}&account_email=${encodeURIComponent(r.account)}`;
      void sendConfigRequest("config.deleteGroupChat", url, { method: "DELETE" }).catch(() => { /* 次回の読み込みで再度消す */ });
    });
  }

  // グループチャットの削除: 設定行そのものを消すだけで、メンバーの個別チャットや実際のメールには一切触れない
  const deleteChatConfig = async (targetId: LocalKey, accountEmail: string) => {
    const stateKey = encodeRoomKey(accountEmail, targetId);
    setChatConfigs(prev => {
      const next = { ...prev };
      delete next[stateKey];
      return next;
    });
    if (selectedSender === stateKey) {
      setSelectedSender(null);
      if (typeof window !== "undefined") {
        localStorage.removeItem("remail_selected_sender");
        localStorage.removeItem("remail_scroll_main");
      }
    }
    // 削除も同じ行の保存として扱う（削除の後に古い値の送り直しで行が戻らないように。削除は何度送っても同じ）
    const url = `/api/config?chat_id=${encodeURIComponent(targetId)}&account_email=${encodeURIComponent(accountEmail)}`;
    await getSaveQueue().save(stateKey, () => sendConfigRequest("config.delete", url, { method: "DELETE" }));
  };

  // UI層（Modals.tsx等）はチャットの識別子として常に複合キー（RoomKeyStr、chatConfigsのstateキーと同じもの）
  // だけを扱う。roomKeyの直接パース（decodeRoomKey）をこのファイル以外に書かないというルールを守るため、
  // UI側から呼ぶ場合は生のupdateChatConfig/deleteChatConfigではなく必ずこちらを経由する
  const updateChatConfigByRoomKey = (room: RoomKeyStr, updates: Partial<ChatConfig>) => {
    const { accountEmail, localKey } = decodeRoomKey(room);
    return updateChatConfig(localKey, updates, accountEmail);
  };
  const deleteChatConfigByRoomKey = (room: RoomKeyStr) => {
    const { accountEmail, localKey } = decodeRoomKey(room);
    return deleteChatConfig(localKey, accountEmail);
  };

  return {
    loadD1Configs, applySyncedSettings, setSyncedSettingsReady, savedSyncedKeyRef, setAccountSetting, alwaysLoadImagesFor, neverLoadImagesFor, setCommonMailSetting, updateChatConfig, deleteChatConfig, updateChatConfigByRoomKey, deleteChatConfigByRoomKey,
  };
}
