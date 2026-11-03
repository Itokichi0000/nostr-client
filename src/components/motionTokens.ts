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
} as const;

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
