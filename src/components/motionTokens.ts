// 動きの決まり（押す大きさ・ばね）。components/motion.tsx と pressFx から使う
/**
 * 動きの決まり。どの画面でも同じ押し心地・同じばねにする（ここの値を変えれば、全部がそろって変わる）。
 * けむりのように、やわらかく、すっと落ち着く動き（行きすぎは少しだけ）
 */
export const MOTION = {
  /** 押したときの大きさ：ふつうのボタン・カード・文字のある札 */
  press: 0.97,
  /** 押したときの大きさ：アイコンだけの小さなもの（投稿の下の操作・スタンプ・タブ・炎の投稿ボタン）。0.97 では指に隠れて見えない */
  pressIcon: 0.9,
  /** 沈むまでの時間（押した瞬間から） */
  sinkMs: 90,
  /** 長押しのあいだ、投稿がゆっくり沈む大きさ（iPhone の長押しメニューのように。メニューが開くとぽんと戻る） */
  peek: 0.955,
  /** 沈みきるまでの時間（長押しが決まるころに沈みきる） */
  peekMs: 420,
  /** 押した行をふわっと塗るまで */
  glowInMs: 70,
  /** 離したあと、塗りがゆっくり消えるまで */
  glowOutMs: 320,
  /**
   * すばやく押して離したときも、塗り・沈みをこれだけは見せる（ミリ秒）。押して離すのが 1 コマで終わると、
   * 押す前の待ち（unstable_pressDelay）の分も含めて、何も起きなかったように見えていた（iPhone の一覧・ボタンは、軽く触れても一瞬光る）
   */
  minPressMs: 110,
  /** Web で、離したあと少し行きすぎて戻るまで（SPRING.release とだいたい同じ長さ） */
  releaseMs: 420,
} as const;

/** ばね（Reanimated の withSpring に渡す値）。用途ごとに 1 つずつ */
export const SPRING = {
  /** 離したとき：少しだけ行きすぎて、ぷにっと戻る */
  release: { damping: 14, stiffness: 380, mass: 0.7 },
  /** 下から出るメニューが出てくるとき */
  sheetIn: { damping: 17, stiffness: 240, mass: 0.8 },
  /** 引いたメニュー・はらったけむりが、離したあと元の位置へ戻るとき */
  settle: { damping: 17, stiffness: 280, mass: 0.8 },
  /** となりへずれて場所をあける・元へ戻る（タブの並べ替え） */
  slide: { damping: 18, stiffness: 300, mass: 0.7 },
  /** 持ち上げる・置く（少し弾む） */
  lift: { damping: 12, stiffness: 320, mass: 0.6 },
  /** スイッチのつまみ */
  toggle: { damping: 16, stiffness: 340, mass: 0.6 },
  /** ふわっと浮かび上がる（Gentle Rise。新しい投稿・メニューのマス目・プロフィール）。行きすぎない */
  appear: { damping: 17, stiffness: 200, mass: 0.8 },
  /** ぽんっと出る・すとんと落ちる・すっと上がる（小さな札・知らせ・送ったメッセージ）。少しだけ弾む */
  pop: { damping: 11, stiffness: 260, mass: 0.7 },
} as const;

/**
 * 動く長さ（ミリ秒）。ばねで動かせないもの（Web の CSS・透明になるだけの動き）に使う。
 * 短めにそろえる（操作を待たせない。けむりのように、すっと出て、すっと消える）
 */
export const DURATION = {
  /** Soft Appear：透明からふわっと現れる */
  appear: 260,
  /** Gentle Rise：下から浮かび上がる（Web。iPhone・Android は SPRING.appear） */
  rise: 340,
  /** Soft Press：押して沈むまで */
  press: MOTION.sinkMs,
  /** Smooth Slide：横に移る */
  slide: 260,
  /** Crossfade：中身が入れ替わる */
  crossfade: 200,
  /** Micro Bounce：済んだときに小さく弾む */
  bounce: 280,
  /** Soft Dismiss：少し縮みながら薄くなって消える */
  dismiss: 190,
} as const;

/**
 * 動きの曲線（cubic-bezier の 4 つの数）。iPhone・Android は Easing.bezier(...CURVE.out)、Web は cssCurve(CURVE.out) で、同じ曲線にする
 */
export const CURVE = {
  /** すっと出て、ゆっくり止まる（現れる・移る） */
  out: [0.22, 1, 0.36, 1],
  /** ゆっくり始まって、すっと消える（消える） */
  in: [0.4, 0, 1, 1],
  /** 入れ替わる */
  inOut: [0.45, 0, 0.25, 1],
  /** 少しだけ行きすぎて、ぷにっと落ち着く（Web でばねの代わり） */
  springy: [0.34, 1.4, 0.64, 1],
  /** Web で、押したものを離したときの戻り（SPRING.release の代わり。springy より少しだけ強く弾む） */
  release: [0.34, 1.45, 0.64, 1],
} as const;

/** CSS の cubic-bezier(...) の文字列にする */
export const cssCurve = (c: readonly number[]) => `cubic-bezier(${c.join(", ")})`;

/** 動く距離・大きさ */
export const DISTANCE = {
  /** Gentle Rise：下から浮かぶ距離（px） */
  rise: 12,
  /** 現れはじめの大きさ */
  appearScale: 0.98,
  /** 送ったメッセージが下から上がる距離（px） */
  send: 26,
  /** 新しい投稿の知らせが上から落ちる距離（px） */
  drop: 22,
  /** Soft Dismiss：消えるときの大きさ */
  dismissScale: 0.94,
} as const;

/** 順に出すときの間（ミリ秒）と、間をあける数の上限（それより後ろは同時に出す。待たせない） */
export const STAGGER = { stepMs: 45, maxSteps: 6 } as const;

/** i 番目を順に出すときの遅れ */
export const staggerDelay = (i: number) => Math.min(Math.max(0, i), STAGGER.maxSteps) * STAGGER.stepMs;

/**
 * 一覧の到着とタブ切替の小さな演出。
 * 初回に動かすのは先頭の少数行だけ。高速スクロール中の再生・無限スクロールの全行アニメーションは避ける。
 */
export const ENTRANCE = {
  feedDurationMs: 240,
  feedOffsetY: 10,
  initialRows: 4,
  initialWindowMs: 1000,
} as const;

/**
 * 端より先へ引いたときのゴムのような伸び（iPhone のスクロールの端と同じ式）。引いた量が大きくなるほど伸びにくくなり、
 * dimension より先へは行かない。offset は端を越えた分（正でも負でも）
 */
export function rubberBand(offset: number, dimension: number, c = 0.55): number {
  if (!Number.isFinite(offset) || dimension <= 0) return 0;
  const d = Math.abs(offset);
  const out = (1 - 1 / ((d * c) / dimension + 1)) * dimension;
  return Math.sign(offset) * out;
}

/**
 * はじいて閉じるとき、画面の外まですべる長さ（ミリ秒）。はじいた速さ（px/ms、PanResponder の vx・vy）のまま
 * 残りの距離を進む長さにする。速くはじけば速く、そっと離せばゆっくり（決まった長さだと、速くはじいたのに一瞬止まって見えた）
 */
export function flingMs(remaining: number, velocity: number, min = 110, max = 260): number {
  const v = Math.abs(velocity);
  const r = Math.abs(remaining);
  if (!Number.isFinite(r) || r === 0) return min;
  if (!Number.isFinite(v) || v < 0.05) return max;
  return Math.round(Math.min(max, Math.max(min, r / v)));
}

/** 押してから ms 経ったときに、見せる時間の残り（すばやく押して離したとき、塗り・沈みを最後まで見せる分） */
export function pressHoldLeft(elapsedMs: number, minMs: number = MOTION.minPressMs): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return minMs;
  return Math.max(0, minMs - elapsedMs);
}
