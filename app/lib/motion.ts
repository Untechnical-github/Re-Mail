// 「動きを減らす」設定（prefers-reduced-motion）。CSS の遷移は globals.css で止める。スクロールなど JS から動かす分はここで合わせる

export function prefersReducedMotion(match: ((q: string) => { matches: boolean }) | undefined = typeof window !== "undefined" ? window.matchMedia?.bind(window) : undefined): boolean {
  return !!match?.("(prefers-reduced-motion: reduce)").matches;
}

/** scrollIntoView / scrollTo の behavior。動きを減らす設定ならすぐ移る */
export function smoothScrollBehavior(match?: Parameters<typeof prefersReducedMotion>[0]): ScrollBehavior {
  return (match === undefined ? prefersReducedMotion() : prefersReducedMotion(match)) ? "auto" : "smooth";
}
