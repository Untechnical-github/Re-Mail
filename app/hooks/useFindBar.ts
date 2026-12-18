// メッセージ画面の検索バー（キーワードのハイライト・上下移動・対象の絞り込み）と、検索結果・返信元へのジャンプ。
// useMailApp.ts から分けた（動きは変えない）
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { SelectionMode, ModalState } from "../types/mail";
import type { Email } from "../types/email";
import { getFindBarBoxKey } from "../lib/filterMatch";
import { initialFindBar, matchesFindBarDirection, type FindBarDirection } from "../lib/findBarFilter";
import { type RoomKeyStr, keysOf } from "../lib/roomKey";
import { countOccurrences } from "../lib/mailAppHelpers";
import type { ComposeDialog } from "./useMailApp";
import type { SetState } from "./mailAppTypes";
import { smoothScrollBehavior } from "../lib/motion";
import { searchResume } from "../lib/searchResume";

type BoxKey = "inbox" | "archive" | "sent" | "spam" | "trash";

// 本文が省略・非表示のとき、メッセージ画面内の検索で本文を取りにいく上限（新しいメールから。Gmail の利用上限を使い切らないため。README §14.4）
export const FIND_BAR_BODY_LIMIT = 100;
type FindMatch = { id: string; field: "subject" | "body"; fieldIndex: number };

export function useFindBar({
  session, emailsRef, setEmails, selectedSender, groupedEmails, isMobile, openChat, partnerLabel,
  findBarOpen, setFindBarOpen, findBarKeyword, setFindBarKeyword, findBarMatchIndex, setFindBarMatchIndex, findBarSearchSubject, setFindBarSearchSubjectState,
  findBarSearchBody, setFindBarSearchBodyState, findBarBoxFilter, setFindBarBoxFilter, hasPushedFindBarRef, skipFindBarAutoCloseRef,
  checkInbox, checkArchive, checkSpam, checkTrash, checkSent, setRevealedCrossPrompts, setModal, setSelectionMode, setSelectedIds,
  setReplyNotFoundToast, isJumpingToReplyRef, setComposeDialog, loadBodies, showMailBody,
}: {
  session: Session | null;
  emailsRef: MutableRefObject<Email[]>;
  setEmails: SetState<Email[]>;
  selectedSender: RoomKeyStr | null;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  isMobile: boolean;
  openChat: (sender: RoomKeyStr, opts?: { replaceHistory?: boolean; fromSearch?: boolean }) => Promise<void>;
  partnerLabel: (room: RoomKeyStr) => string;
  findBarOpen: boolean;
  setFindBarOpen: SetState<boolean>;
  findBarKeyword: string;
  setFindBarKeyword: SetState<string>;
  findBarMatchIndex: number;
  setFindBarMatchIndex: SetState<number>;
  findBarSearchSubject: boolean;
  setFindBarSearchSubjectState: SetState<boolean>;
  findBarSearchBody: boolean;
  setFindBarSearchBodyState: SetState<boolean>;
  findBarBoxFilter: Record<BoxKey, boolean>;
  setFindBarBoxFilter: SetState<Record<BoxKey, boolean>>;
  hasPushedFindBarRef: MutableRefObject<boolean>;
  skipFindBarAutoCloseRef: MutableRefObject<boolean>;
  checkInbox: boolean;
  checkArchive: boolean;
  checkSpam: boolean;
  checkTrash: boolean;
  checkSent: boolean;
  setRevealedCrossPrompts: SetState<string[]>;
  setModal: SetState<ModalState>;
  setSelectionMode: SetState<SelectionMode>;
  setSelectedIds: SetState<string[]>;
  setReplyNotFoundToast: SetState<boolean>;
  isJumpingToReplyRef: MutableRefObject<boolean>;
  setComposeDialog: SetState<ComposeDialog | null>;
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<{ loaded: Email[]; failed: Email[] }>;
  showMailBody: boolean;
}) {
  // 方向（送信／受信）。場所の選択肢に送信済みは無く、送ったメールは方向で絞る（app/lib/findBarFilter.ts）
  const [findBarDirection, setFindBarDirectionState] = useState<FindBarDirection>("all");
  // field/fieldIndex: 同じメッセージ内に複数のハイライト箇所がある場合、
  // どのフィールド（件名/本文）の何番目（0始まり）にスクロールするか指定する（省略時は最初に見つかったmark）
  const scrollToMsg = (id: string, field?: "subject" | "body", fieldIndex?: number) => {
    // 読み込み直後は要素がまだDOMに反映されていない、あるいはレイアウトが確定していないことがあるため、
    // 2フレーム待ってから実行する（1フレームだけだとスクロール位置がずれてボタンを通り過ぎることがあった）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const container = document.getElementById(`msg-${id}`);
        let target: Element | null | undefined = container;
        if (field !== undefined && fieldIndex !== undefined) {
          target = container?.querySelector(`mark[data-field="${field}"][data-match-index="${fieldIndex}"]`) || container?.querySelector("mark") || container;
        } else {
          target = container?.querySelector("mark") || container;
        }
        target?.scrollIntoView({ behavior: smoothScrollBehavior(), block: "center" });
      });
    });
  };

  // 検索バー用: 現在開いているチャット内でキーワードに一致する「箇所」の一覧
  // （画面表示順＝時系列の古い順。groupedEmails自体は新しい順なので反転させる）
  // 同じメッセージ内に複数回キーワードが出現する場合、それぞれを別カウントの一致として扱う。
  // fieldIndex はそのフィールド（件名/本文）内での出現番号（0始まり）で、
  // HighlightText/BodyWithLinksが振るdata-match-indexと対応させる
  // 件名/本文のチェックボックス、および場所フィルター（受信箱/アーカイブ等）で絞り込む
  const findBarMatches = useMemo(() => {
    if (!findBarOpen || !selectedSender) return [];
    const kw = findBarKeyword.trim().toLowerCase();
    if (!kw || (!findBarSearchSubject && !findBarSearchBody)) return [];
    const msgs = groupedEmails[selectedSender] || [];
    const result: FindMatch[] = [];
    [...msgs].reverse().forEach((e) => {
      if (!findBarBoxFilter[getFindBarBoxKey(e)]) return;
      if (!matchesFindBarDirection(findBarDirection, e.isMe === true)) return;
      if (findBarSearchSubject) {
        const count = countOccurrences(e.subject || "", kw);
        for (let i = 0; i < count; i++) result.push({ id: e.id, field: "subject", fieldIndex: i });
      }
      // 本文をまだ取っていないメールの body は冒頭（snippet）なので数えない（取れてから数える。件数が途中で変わらないように）
      if (findBarSearchBody && !e.partial) {
        const count = countOccurrences(e.body || "", kw);
        for (let i = 0; i < count; i++) result.push({ id: e.id, field: "body", fieldIndex: i });
      }
    });
    return result;
  }, [findBarOpen, findBarKeyword, selectedSender, groupedEmails, findBarSearchSubject, findBarSearchBody, findBarBoxFilter, findBarDirection]);

  // 本文が省略・非表示のときは、検索に必要な本文をここで取る（新しい順に上限まで。検索対象の場所・方向のメールだけ。
  // 本文を見ない（件名だけ）ときは、件名が一致したメールだけ全文を出すために取る）。表示にする設定のときは useMailApp.ts が取る
  const findBarActive = findBarOpen && !!selectedSender && !!findBarKeyword.trim() && (findBarSearchBody || findBarSearchSubject);
  const bodyScope = (() => {
    if (!findBarActive || !selectedSender) return { scope: [] as Email[], skipped: 0 };
    const kw = findBarKeyword.trim().toLowerCase();
    const candidates = (groupedEmails[selectedSender] || [])
      .filter(e => !e.id.startsWith("fake-") && findBarBoxFilter[getFindBarBoxKey(e)] && matchesFindBarDirection(findBarDirection, e.isMe === true)
        && (findBarSearchBody || countOccurrences(e.subject || "", kw) > 0))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    if (showMailBody) return { scope: candidates, skipped: 0 };
    return { scope: candidates.slice(0, FIND_BAR_BODY_LIMIT), skipped: Math.max(0, candidates.length - FIND_BAR_BODY_LIMIT) };
  })();
  const bodyPending = bodyScope.scope.filter(e => e.partial);
  const bodyPendingKey = bodyPending.map(e => e.id).join(",");
  const [bodyFailed, setBodyFailed] = useState(false); // 直前の取得で取れないメールがあった（取り直しの待ち）
  const [bodyRetryTick, setBodyRetryTick] = useState(0);
  const bodyRetryRef = useRef(0);
  useEffect(() => {
    if (showMailBody || bodyPending.length === 0) { bodyRetryRef.current = 0; return; }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void loadBodies(bodyPending, { force: bodyRetryRef.current > 0 }).then(({ failed }) => {
      if (cancelled) return;
      setBodyFailed(failed.length > 0);
      if (failed.length === 0) { bodyRetryRef.current = 0; return; }
      // 取れなかった分は少しあけて取り直す（5秒・15秒・30秒あと。それでも取れなければ、取れていない件数を出したままにする）
      const delays = [5_000, 15_000, 30_000];
      if (bodyRetryRef.current >= delays.length) return;
      timer = setTimeout(() => { bodyRetryRef.current += 1; setBodyRetryTick(t => t + 1); }, delays[bodyRetryRef.current]);
    });
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 取る対象のメールが変わったとき・取り直しの時計のときだけ（loadBodies は取れたメールを一覧に反映する）
  }, [bodyPendingKey, showMailBody, bodyRetryTick]);
  // 検索バーに出す本文の取得の状況：未取得の件数・取得中か・上限で対象外になった古いメールの数
  const findBarBodyStatus = { pending: bodyPending.length, loading: bodyPending.length > 0 && !bodyFailed, skipped: bodyScope.skipped, limit: FIND_BAR_BODY_LIMIT };

  // 本文を取って一致の並びが変わっても、フォーカスしている一致箇所が動かないようにする（箇所の識別で追う）。
  // 検索結果から開いたときは、本文を取れてその箇所が一致の並びに出たときにフォーカスを当てる
  const focusRef = useRef<FindMatch | null>(null);
  const pendingFocusRef = useRef<{ id: string; field: "subject" | "body" } | null>(null);
  useEffect(() => {
    const same = (a: FindMatch, b: FindMatch) => a.id === b.id && a.field === b.field && a.fieldIndex === b.fieldIndex;
    const want = pendingFocusRef.current;
    if (want) {
      const idx = findBarMatches.findIndex(m => m.id === want.id && m.field === want.field && m.fieldIndex === 0);
      if (idx >= 0) { pendingFocusRef.current = null; focusRef.current = findBarMatches[idx]; setFindBarMatchIndex(idx); return; }
      // タップした側に一致が無いと分かったら（件名は常に分かる。本文は取れた後）、同じメールの別の側の先頭にフォーカスする
      const known = want.field === "subject" || !bodyPending.some(e => e.id === want.id);
      const alt = known ? findBarMatches.findIndex(m => m.id === want.id) : -1;
      if (alt >= 0) { pendingFocusRef.current = null; focusRef.current = findBarMatches[alt]; setFindBarMatchIndex(alt); scrollToMsg(want.id, findBarMatches[alt].field, findBarMatches[alt].fieldIndex); return; }
      if (known) pendingFocusRef.current = null;
      return;
    }
    const focus = focusRef.current;
    if (!focus || findBarMatchIndex < 0) return;
    const cur = findBarMatches[findBarMatchIndex];
    if (cur && same(cur, focus)) return;
    setFindBarMatchIndex(findBarMatches.findIndex(m => same(m, focus)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 一致の並びが変わったときだけ
  }, [findBarMatches]);

  const goToFindMatch = (index: number) => {
    if (findBarMatches.length === 0) return;
    const wrapped = ((index % findBarMatches.length) + findBarMatches.length) % findBarMatches.length;
    setFindBarMatchIndex(wrapped);
    const target = findBarMatches[wrapped];
    focusRef.current = target;
    // 現在のフィルターでは他の場所に隠れている可能性があるため、reveal 済み扱いにする
    setRevealedCrossPrompts(prev => prev.includes(target.id) ? prev : [...prev, target.id]);
    scrollToMsg(target.id, target.field, target.fieldIndex);
  };

  const goToNextFindMatch = () => {
    if (findBarMatchIndex === -1) goToFindMatch(0);
    else goToFindMatch(findBarMatchIndex + 1);
  };

  const goToPrevFindMatch = () => {
    if (findBarMatchIndex === -1) goToFindMatch(findBarMatches.length - 1);
    else goToFindMatch(findBarMatchIndex - 1);
  };

  const updateFindBarKeyword = (val: string) => {
    pendingFocusRef.current = null;
    setFindBarKeyword(val);
    setFindBarMatchIndex(-1);
  };

  const setFindBarSearchSubject = (checked: boolean) => {
    setFindBarSearchSubjectState(checked);
    setFindBarMatchIndex(-1);
  };

  const setFindBarSearchBody = (checked: boolean) => {
    setFindBarSearchBodyState(checked);
    setFindBarMatchIndex(-1);
  };

  const setFindBarDirection = (d: FindBarDirection) => {
    setFindBarDirectionState(d);
    setFindBarMatchIndex(-1);
  };

  const setFindBarBox = (key: "inbox" | "archive" | "sent" | "spam" | "trash", checked: boolean) => {
    setFindBarBoxFilter(prev => ({ ...prev, [key]: checked }));
    setFindBarMatchIndex(-1);
  };

  const closeFindBar = () => {
    pendingFocusRef.current = null;
    focusRef.current = null;
    setFindBarOpen(false);
    setFindBarKeyword("");
    setFindBarMatchIndex(-1);
    if (hasPushedFindBarRef.current) {
      hasPushedFindBarRef.current = false;
      if (window.history.state?.action === "findbar") {
        window.history.back();
      }
    }
  };

  // メッセージ画面の検索ボタンから、モーダルを介さず直接検索バーを開く
  const openFindBar = () => {
    if (!selectedSender) return;
    setFindBarKeyword("");
    setFindBarMatchIndex(-1);
    setFindBarSearchSubjectState(true);
    setFindBarSearchBodyState(true);
    // 既存のチェックボックスとは非同期（別管理）だが、開いた時点の状態を初期値として引き継ぐ
    const init = initialFindBar({ inbox: checkInbox, archive: checkArchive, sent: checkSent, spam: checkSpam, trash: checkTrash });
    setFindBarBoxFilter(init.boxes);
    setFindBarDirectionState(init.direction);
    setFindBarOpen(true);
    if (typeof window !== "undefined" && window.history.state?.action !== "findbar") {
      window.history.pushState({ action: "findbar" }, "", window.location.href);
      hasPushedFindBarRef.current = true;
    }
  };

  // 検索モーダルの件名/本文タブから結果をクリックしたときのジャンプ処理。
  // 検索結果は既に読み込み済みのデータ（allUniqueEmails）から生成されているため、
  // jumpToReplyTarget と異なりGmailへの再取得は不要で、チャットを開いてメッセージ画面上部に
  // Ctrl+F風の検索バー（ハイライト・次/前の一致への移動）を表示する。
  //
  // 注意: モーダルを閉じる際、exitAfterAction()（内部で window.history.go(-N) を使う）は使わない。
  // go()/back() は非同期に処理されるため、その直後に同期的に pushState を重ねると、
  // go() が実行される頃には履歴の位置がずれてしまい、意図しないエントリ（検索バー用など）を
  // 消費してポップされてしまう（＝開いた直後に検索バーが消える不具合の原因だった）。
  // そのため、検索モーダル用のエントリはここで同期的に replaceState で上書きし、
  // go()/back() を一切使わずに済ませる。
  const jumpToSearchResult = (sender: RoomKeyStr, msgId: string, keyword: string, field: "subject" | "body", keepModal = false) => {
    // PCの新しいUIでは検索カラムを残し、右側にメッセージ画面を開く（2026-12-18）
    if (!keepModal) setModal(null);
    setSelectionMode("none");
    setSelectedIds([]);
    // 現在のフィルターでは他の場所（アーカイブ等）に隠れている可能性があるため、reveal 済み扱いにする
    setRevealedCrossPrompts(prev => prev.includes(msgId) ? prev : [...prev, msgId]);
    skipFindBarAutoCloseRef.current = true;
    // 検索結果から開いたときも対象は件名・本文の両方（∧∨で両方の一致を巡れる）。フォーカスの開始位置だけタップした側に合わせる（README §14.4）
    setFindBarSearchSubjectState(true);
    setFindBarSearchBodyState(true);
    // 検索バー独自の場所フィルターは、ジャンプ先のメッセージを誤って除外しないようにリセットする
    // （検索モーダル側の場所フィルターは既に別に適用済みのため、ここでは絞り込みは引き継がない）
    // 既定のアーカイブ・迷惑・ゴミ箱は外す（README §14.4）。ジャンプ先のメールの場所だけは通す
    const targetBox = (groupedEmails[sender] || []).find(e => e.id === msgId);
    setFindBarBoxFilter({ ...initialFindBar({ inbox: true, archive: false, sent: true, spam: false, trash: false }).boxes, ...(targetBox ? { [getFindBarBoxKey(targetBox)]: true } : {}) });
    setFindBarDirectionState("all");

    // 検索結果から開いたとき（検索の画面が閉じるとき）は検索を開いた記録を置き換えず残す（戻る先。README §14.7）
    const fromSearch = !keepModal && searchResume.isPending();
    const cameFromModal = !fromSearch && typeof window !== "undefined" && window.history.state?.action === "modal";
    // モバイルでは openChat 自身が {chat: sender} を積む。検索モーダルのエントリは
    // そのままそのチャット用エントリへ置き換える（新規に積まない）
    openChat(sender, { replaceHistory: !keepModal && cameFromModal, fromSearch });
    // デスクトップは openChat がチャット用の履歴操作をしないため、ここで検索モーダルの
    // エントリをそのまま検索バー用エントリへ置き換える（検索カラムを残すときは履歴を触らない）
    if (!keepModal && !isMobile && cameFromModal) {
      window.history.replaceState({ action: "findbar" }, "", window.location.href);
      hasPushedFindBarRef.current = true;
    }
    // 検索モーダルの結果はメッセージ単位（そのメッセージ内の何番目の出現かは指定されない）なので、
    // 該当メッセージの中では先頭（0番目）の出現位置へスクロールする
    scrollToMsg(msgId, field, 0);

    // どの一致にフォーカスするかは、一致の並びができてから決める（本文を取るまで本文の一致は数えられない）
    pendingFocusRef.current = { id: msgId, field };
    focusRef.current = null;

    setFindBarKeyword(keyword);
    setFindBarOpen(true);
    setFindBarMatchIndex(-1);

    if (fromSearch) {
      // 戻るで検索結果へ戻れるよう、検索バーの記録は積まない（検索バーは戻ると閉じる扱いだけ。チャットの記録の上に重ねない）
    } else if (isMobile) {
      // モバイルは openChat が積んだ {chat: sender} の上に、検索バー用エントリを新たに積む
      // （戻るボタンを押すと検索バーだけ閉じ、チャットは開いたままになる）
      window.history.pushState({ action: "findbar" }, "", window.location.href);
      hasPushedFindBarRef.current = true;
    } else if (!keepModal && !cameFromModal) {
      window.history.pushState({ action: "findbar" }, "", window.location.href);
      hasPushedFindBarRef.current = true;
    }
  };

  const showReplyNotFoundToast = () => {
    setReplyNotFoundToast(true);
    setTimeout(() => setReplyNotFoundToast(false), 2000);
  };

  // Discord風の返信チップをクリックしたときのジャンプ処理。
  // ①今のフィルターで表示中 → そのままスクロール
  // ②読み込み済みだが他の場所（アーカイブ等）にあり「〜が含まれています」のプロンプトになっている → そのボタンへスクロール
  // ③まだ読み込んでいない過去のメール、またはローカルのラベル情報が古い可能性がある場合 →
  //   Message-IDを指定してGmailに直接問い合わせ（rfc822msgid: 検索）、最新の状態で上書きする
  // ④見つからない（削除済み等） → 「このメールは存在しません」をトースト表示
  const jumpToReplyTarget = async (email: Email) => {
    if (!selectedSender || isJumpingToReplyRef.current) return;
    const targetId = email.replyToId as string | undefined;
    const targetHeader = email.inReplyTo as string | undefined;
    if (!targetId && !targetHeader) return;

    const matches = (m: Email) => (!!targetId && m.id === targetId) || (!!targetHeader && !!m.messageIdHeader && m.messageIdHeader === targetHeader);
    // 返信元は同じスレッド上のメッセージなので、返信メール自身と同じアカウントに属する
    const lookupAccountEmail = email.accountId || session?.user?.email || "";
    const lookupParams = new URLSearchParams({ lookupByMessageId: targetHeader || "" });
    if (lookupAccountEmail !== (session?.user?.email || "")) lookupParams.append("accountEmail", lookupAccountEmail);

    const already = emailsRef.current.find(matches);
    // 返信元がほかのチャットのメール（返信元はほかのチャットからも選べる）なら、確かめてからそのチャットへ移ってスクロールする
    if (already && !(groupedEmails[selectedSender] || []).some(matches)) {
      const otherRoom = keysOf(groupedEmails).find(room => room !== selectedSender && (groupedEmails[room] || []).some(matches));
      if (otherRoom) {
        setComposeDialog({
          kind: "confirm",
          message: `返信元のメールがある${partnerLabel(otherRoom)}とのチャットに移りますか？`,
          confirmLabel: "移る",
          cancelLabel: "やめる",
          onConfirm: () => {
            setRevealedCrossPrompts(prev => prev.includes(already.id) ? prev : [...prev, already.id]);
            void openChat(otherRoom).then(() => scrollToMsg(already.id));
          },
        });
        return;
      }
    }
    // 移動などの楽観的更新がこのメッセージに正しく反映されていない場合に備え、
    // 見つかった場合もすぐ確定させず、裏で最新状態を取得して上書きする（表示は先にスクロールする）
    if (already) { scrollToMsg(already.id); }

    if (!targetHeader) {
      if (!already) showReplyNotFoundToast();
      return;
    }

    if (already && !isJumpingToReplyRef.current) {
      // 既存表示は崩さず、裏で静かに最新情報へ更新するだけ（見つからなくてもトーストは出さない）
      fetch(`/api/emails?${lookupParams.toString()}`)
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          if (data?.found && data.email) {
            const taggedEmail = { ...data.email, accountId: lookupAccountEmail };
            setEmails(prev => {
              const idx = prev.findIndex(e => e.id === taggedEmail.id);
              if (idx === -1) return prev;
              const next = [...prev];
              next[idx] = taggedEmail;
              return next;
            });
          }
        })
        .catch(() => {});
      return;
    }

    isJumpingToReplyRef.current = true;
    try {
      const res = await fetch(`/api/emails?${lookupParams.toString()}`);
      const data = res.ok ? await res.json() : { found: false };
      if (data.found && data.email) {
        const taggedEmail = { ...data.email, accountId: lookupAccountEmail };
        setEmails(prev => {
          const idx = prev.findIndex(e => e.id === taggedEmail.id);
          if (idx === -1) return [...prev, taggedEmail];
          const next = [...prev];
          next[idx] = taggedEmail; // ローカルに古い情報が残っていた場合に備え、最新の内容で上書きする
          return next;
        });
        scrollToMsg(taggedEmail.id);
      } else {
        showReplyNotFoundToast();
      }
    } catch {
      showReplyNotFoundToast();
    } finally {
      isJumpingToReplyRef.current = false;
    }
  };

  return {
    findBarMatches, findBarBodyStatus, goToNextFindMatch, goToPrevFindMatch, updateFindBarKeyword, setFindBarSearchSubject, setFindBarSearchBody, setFindBarBox, findBarDirection, setFindBarDirection, closeFindBar, openFindBar,
    jumpToSearchResult, jumpToReplyTarget,
  };
}
