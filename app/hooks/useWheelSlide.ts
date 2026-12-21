"use client";

// トラックパッドの2本指の横スライドを、指の横スライドと同じ処理（start・move・end）に流す（lib/wheelSwipe.ts。2026-12-21 本人指示）。
// 返す ref を付けた要素（ヘッダーの無い画面）の上にマウスポインターがあるときだけ受ける。ほかの画面の上ではブラウザのジェスチャー（戻る・進む）のまま。
// 入力欄・横にスクロールする箱・シートの上で始めたスライドもブラウザに任せる。縦のスライドは普通にスクロールさせる
import { useEffect, useRef, useState } from "react";
import { addWheel, blocksBrowser, isTrackpadSlide, startWheelSlide, WHEEL_SLIDE_END_MS, type WheelSlide } from "../lib/wheelSwipe";
import { usesHorizontal } from "./useNavSwipe";

export type SlideHandlers = {
  /** 指を置いた（スライドを始めた）。root は受けている要素 */
  start: (x: number, y: number, target: EventTarget | null, root: HTMLElement) => void;
  /** 指が (x, y) へ動いた */
  move: (x: number, y: number) => void;
  /** 指を離した */
  end: () => void;
  /** 取り消された（受けるのをやめた） */
  cancel: () => void;
};

/** 受ける要素に付ける ref を返す（あとから出る要素にも付くよう、要素が変わったら付け直す） */
export function useWheelSlide(enabled: boolean, handlers: SlideHandlers): (el: HTMLElement | null) => void {
  const [el, setEl] = useState<HTMLElement | null>(null);
  // 指を離したとみなすのはタイマーなので、そのときの最新の処理を呼ぶ
  const handlersRef = useRef(handlers);
  useEffect(() => { handlersRef.current = handlers; });
  useEffect(() => {
    if (!enabled || !el) return;
    let slide: WheelSlide | null = null;
    // 入力欄・横にスクロールする箱の上で始めた（そのスライドはブラウザに任せる）
    let pass = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      timer = null;
      const ours = !!slide && !pass;
      slide = null;
      pass = false;
      if (ours) handlersRef.current.end();
    };
    const onWheel = (e: WheelEvent) => {
      if (!isTrackpadSlide(e)) return;
      if (!slide) {
        slide = startWheelSlide(e.clientX, e.clientY);
        pass = usesHorizontal(e.target, el);
        if (!pass) handlersRef.current.start(e.clientX, e.clientY, e.target, el);
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(finish, WHEEL_SLIDE_END_MS);
      if (pass) return;
      slide = addWheel(slide, e.deltaX, e.deltaY);
      if (blocksBrowser(slide, e.deltaX, e.deltaY)) e.preventDefault();
      handlersRef.current.move(slide.x + slide.dx, slide.y + slide.dy);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (timer) clearTimeout(timer);
      if (slide && !pass) handlersRef.current.cancel();
    };
  }, [el, enabled]);
  return setEl;
}
