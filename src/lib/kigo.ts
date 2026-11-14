// i18n-ignore-file（日本語の投稿の中の季語を見分ける言葉。季節の名前 SEASONS[].label は出すところで t() する。辞書 en/lib.ts に訳あり）
// 季語の小さな辞書（春・夏・秋・冬・新年）。川柳・俳句モードで、本文に入っていたら季節の色で印を付ける。
// 歳時記のすべてではなく、よく使うものだけ（目安）
export type Season = "spring" | "summer" | "autumn" | "winter" | "newyear";
export type Kigo = { word: string; season: Season };

export const SEASONS: Record<Season, { label: string; color: string }> = {
  spring: { label: "春", color: "#e0679a" },
  summer: { label: "夏", color: "#1f9d6b" },
  autumn: { label: "秋", color: "#c2452d" },
  winter: { label: "冬", color: "#3b82c4" },
  newyear: { label: "新年", color: "#b8901a" },
};

const WORDS: Record<Season, string[]> = {
  spring: [
    "桜", "さくら", "花見", "花冷え", "春風", "春雨", "春一番", "春めく", "春休み", "菜の花", "梅", "鶯", "うぐいす", "蝶", "蛙", "かえる",
    "燕", "つばめ", "雛祭", "ひなまつり", "卒業", "入学", "朧月", "雪解け", "蒲公英", "たんぽぽ", "土筆", "つくし", "蓬", "山笑ふ", "花粉",
  ],
  summer: [
    "夏休み", "夏祭り", "蝉", "せみ", "花火", "風鈴", "浴衣", "ゆかた", "金魚", "かき氷", "麦茶", "向日葵", "ひまわり", "夕立", "入道雲",
    "蛍", "ほたる", "梅雨", "紫陽花", "あじさい", "若葉", "青葉", "扇風機", "西瓜", "すいか", "日焼け", "冷やし中華", "蚊", "万緑",
  ],
  autumn: [
    "秋晴れ", "秋風", "紅葉", "もみじ", "月見", "名月", "十五夜", "秋刀魚", "さんま", "鈴虫", "虫の声", "芒", "すすき", "柿", "栗",
    "稲刈り", "新米", "台風", "赤とんぼ", "蜻蛉", "とんぼ", "朝顔", "運動会", "萩", "銀杏", "松茸", "夜長", "天高し", "秋の夜",
  ],
  winter: [
    "冬休み", "雪", "ゆき", "木枯らし", "こたつ", "炬燵", "蜜柑", "みかん", "霜", "氷", "吹雪", "鍋", "おでん", "焚き火", "たき火",
    "大晦日", "年越し", "除夜の鐘", "冬至", "柚子湯", "マフラー", "手袋", "雪だるま", "白鳥", "落葉", "クリスマス", "息白し", "小春",
  ],
  newyear: ["正月", "元旦", "元日", "初日の出", "初詣", "門松", "年賀状", "お年玉", "雑煮", "おせち", "書き初め", "初夢", "鏡餅", "羽子板", "福袋", "七草"],
};

/** 長いものから当てる（「梅雨」を「梅」より先に、「雪解け」を「雪」より先に） */
const ALL: Kigo[] = (Object.keys(WORDS) as Season[])
  .flatMap((season) => WORDS[season].map((word) => ({ word, season })))
  .sort((a, b) => b.word.length - a.word.length);

/** 本文にある季語（いちばん長いもの）。なければ null */
export function findKigo(text: string): Kigo | null {
  if (!text) return null;
  for (const k of ALL) if (text.includes(k.word)) return k;
  return null;
}

export const KIGO_COUNT = ALL.length;
