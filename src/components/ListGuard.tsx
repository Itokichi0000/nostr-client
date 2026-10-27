// 一覧（FlashList）の「描き直しが終わらない」エラーで、アプリ全体がエラーの画面にならないようにする。
// FlashList は行の高さが決まるまで最大 40 回続けて描き直す。同じ画面でほかの部品も描き直しを頼むと、
// React の上限（続けて 50 回）を超えて「Maximum update depth exceeded（#185）」で止まっていた（Mac アプリで本人が報告）。
// そのときは一覧だけを作り直す（読んでいた位置は先頭に戻る）。ほかのエラーと、短いあいだに何度も起きるときは、そのまま上へ渡す
import { useFocusEffect } from "expo-router";
import { Activity, Component, useCallback, useState, type ReactNode } from "react";
import { Platform } from "react-native";

// 隠れているあいだ（Activity）に一覧が減っても落ちないように、FlashList を直しておく
import "@/lib/flashListFix";

const isUpdateDepth = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e);
  return /Maximum update depth|error #185|#185;/.test(m);
};

/** 一覧が作り直されたときに数える（重さの記録で見られるように） */
export const listGuardCounters = { rebuilt: 0 };

type State = { error: unknown; key: number; fatal: boolean };

export class ListGuard extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, key: 0, fatal: false };
  /** 作り直した時刻（30 秒に 3 回までにする） */
  private rebuilds: number[] = [];

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error };
  }

  componentDidCatch(error: unknown) {
    const now = Date.now();
    this.rebuilds = this.rebuilds.filter((t) => now - t < 30_000);
    if (!isUpdateDepth(error) || this.rebuilds.length >= 3) {
      this.setState({ fatal: true });
      return;
    }
    this.rebuilds.push(now);
    listGuardCounters.rebuilt += 1;
    // 次の描画で、一覧を作り直す
    setTimeout(() => this.setState((s) => (s.fatal ? null : { error: null, key: s.key + 1, fatal: false })), 0);
  }

  render() {
    const { error, key, fatal } = this.state;
    // 作り直せないもの（ほかのエラー・何度も起きる）は、アプリのエラーの画面に任せる
    if (error && (fatal || !isUpdateDepth(error))) throw error;
    if (error) return null;
    return <Wrap key={key}>{this.props.children}</Wrap>;
  }
}

/**
 * Web 版で、ほかの画面・タブを開いているあいだは一覧を止める（React の Activity）。
 * 隠れた一覧は高さが 0 になり、FlashList が「見えている範囲」を測れずに全部の行を描いていた
 * （投稿を開くたびに、裏のホームの 100 件以上を一度に描いて固まっていた）。止めているあいだは測り直さず、戻ったら測り直す
 */
function Wrap({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setHidden(false);
      return () => {
        if (Platform.OS === "web") setHidden(true);
      };
    }, []),
  );
  return <Activity mode={hidden ? "hidden" : "visible"}>{children}</Activity>;
}
