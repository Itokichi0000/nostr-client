// パソコン（Web 版・Mac アプリ）：アイコンだけのボタンにマウスを乗せると、何のボタンかの説明（title）が出るようにする。
// ボタンには読み上げの名前（aria-label）が付いているが、目で見る人には出ていなかった（Amethyst のデスクトップ版の HoverTooltip と同じ）。
// 1 つずつのボタンに書く代わりに、マウスが乗ったときに、文字のないボタンへ aria-label を title として写す（乗せたときだけ動くので軽い）
const SELECTOR = '[role="button"],[role="link"],[role="tab"],button,a';
/** 写した印（ボタンの名前が変わったら、写し直す） */
const MARK = "data-auto-title";
const MAX = 80;

function onOver(e: PointerEvent) {
  if (e.pointerType && e.pointerType !== "mouse") return;
  const target = e.target as Element | null;
  const el = target?.closest?.(SELECTOR) as HTMLElement | null;
  if (!el) return;
  // 自分で title を付けたもの・マウスを乗せるとプロフィールのカードが出るもの（HoverCard）には付けない
  if (el.hasAttribute("title") && !el.hasAttribute(MARK)) return;
  if (el.closest("[data-hovercard]")) return;
  const label = el.getAttribute("aria-label")?.trim();
  // 文字が見えているボタン（「フォロー」など）には付けない。アイコンだけのもの
  if (!label || el.innerText?.trim()) return;
  const title = label.length > MAX ? `${label.slice(0, MAX - 1)}…` : label;
  if (el.getAttribute("title") !== title) {
    el.setAttribute("title", title);
    el.setAttribute(MARK, "1");
  }
}

let installed = false;
export function installWebTitles() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("pointerover", onOver, { capture: true, passive: true });
}

installWebTitles();
