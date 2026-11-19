// NIP-06 の 12 語の言葉（シード）：新しく作ったアカウントの控え（SeedWordsBackup）と、ログインで言葉から入れる（SeedWordsInput）。
// 言葉から鍵を作るのは nostr-tools の nip06（nostr/seedWords.ts）。12 語そのものはどこにも保存しない
import { NDKPrivateKeySigner } from "@nostr-dev-kit/ndk";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { isAndroid } from "@/lib/deviceWords";
import { feedback } from "@/lib/feedback";
import { copySecret, SECRET_CLEAR_SEC } from "@/lib/secretClipboard";
import { nsecFromWords, wordsLookValid } from "@/nostr/seedWords";
import { t } from "@/i18n";

/** 新しく作ったアカウントの 12 語。はじめは隠し、「表示」で番号つきに並べる */
export function SeedWordsBackup({ words }: { words: string }) {
  const [shown, setShown] = useState(false);
  const list = words.split(" ");
  return (
    <View className="gap-[8px] rounded-[14px] border border-line bg-chip p-[12px]">
      <View className="flex-row items-center gap-[6px]">
        <Icon name="key" size={15} tone="accent" />
        <Txt className="flex-1 text-[12px] font-bold">{t("12 語の言葉でも控えられます（nsec とどちらか片方で大丈夫です）")}</Txt>
      </View>
      {shown ? (
        <View testID="seed-words" accessibilityLabel={t("12 語の言葉（表示中。読み上げません）")} className="flex-row flex-wrap gap-[6px]">
          {list.map((w, i) => (
            <View key={`${i}:${w}`} className="min-w-[30%] flex-row items-center gap-[4px] rounded-[10px] bg-panel px-[8px] py-[5px]">
              <Txt tone="sub" className="text-[11px]">
                {i + 1}
              </Txt>
              <Txt className="text-[13px]" selectable>
                {w}
              </Txt>
            </View>
          ))}
        </View>
      ) : (
        <Txt tone="sub" className="text-[12px]">
          {t("•••• •••• •••• •••• ••••（隠しています）")}
        </Txt>
      )}
      <View className="flex-row flex-wrap gap-[6px]">
        <Button size="sm" icon={shown ? "eye-off" : "eye"} label={shown ? t("言葉を隠す") : t("言葉を表示")} onPress={() => setShown(!shown)} />
        <Button
          size="sm"
          icon="copy"
          label={t("言葉をコピー")}
          onPress={() => void copySecret(words).then(() => toast(t("言葉をコピーしました。{n} 秒たつとクリップボードから消します", { n: SECRET_CLEAR_SEC }), "ok", { ms: 6000 }))}
        />
      </View>
      <Txt tone="sub" className="text-[12px] leading-[18px]">
        {t("nsec と同じく、この言葉があればだれでもこのアカウントを使えます。紙に順番どおりに書いて、誰にも見せないでください。この言葉は保存しません（あとから表示できません）。")}
      </Txt>
    </View>
  );
}

/** ログイン：12 語の言葉から鍵を作って、nsec の欄に入れる（そのあとはふつうの「保存してログイン」） */
export function SeedWordsInput({ onNsec }: { onNsec: (nsec: string) => void }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [npub, setNpub] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} hitSlop={6} className="flex-row items-center gap-[6px] self-start">
        <Icon name="key" size={14} tone="accent" />
        <Txt tone="accent" className="text-[13px] font-bold">
          {t("12 語の言葉（シード）で入れる")}
        </Txt>
      </Pressable>
    );
  }

  const make = () => {
    setProblem(null);
    setNpub(null);
    if (!wordsLookValid(words)) {
      feedback.error();
      setProblem(t("言葉が正しくありません（12 語・つづり・順番を確かめてください）"));
      return;
    }
    setBusy(true);
    // 言葉から鍵を作るのは少し時間がかかるので、先に「作っています」を描いてから
    setTimeout(() => {
      try {
        const nsec = nsecFromWords(words);
        setNpub(new NDKPrivateKeySigner(nsec).npub);
        onNsec(nsec);
        setWords("");
        feedback.tap();
      } catch (e) {
        feedback.error();
        setProblem(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    }, 40);
  };

  return (
    <View className="gap-[8px] rounded-[14px] bg-chip p-[10px]">
      <Txt className="text-[12.5px] font-bold">{t("12 語の言葉（NIP-06）")}</Txt>
      <TextField
        value={words}
        onChangeText={setWords}
        placeholder={t("言葉を空白で区切って、順番どおりに")}
        accessibilityLabel={t("12 語の言葉")}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        textContentType="none"
        autoComplete="off"
        importantForAutofill="no"
        // Android のキーボード（Gboard など）に言葉を覚えさせない（パスワードの欄と同じ扱い。iPhone は複数行のまま）
        keyboardType={isAndroid ? "visible-password" : "default"}
      />
      <View className="flex-row flex-wrap gap-[6px]">
        <Button size="sm" icon="key" variant="accent" label={busy ? t("作っています…") : t("言葉から鍵を作る")} disabled={busy || !words.trim()} onPress={make} />
        <Button size="sm" label={t("やめる")} onPress={() => (setOpen(false), setWords(""), setProblem(null))} />
      </View>
      {npub ? (
        <Txt tone="sub" className="text-[12px] leading-[18px]" accessibilityLiveRegion="polite">
          {t("この言葉の公開鍵：{npub}。合っていれば、下のボタンでログインしてください", { npub: `${npub.slice(0, 16)}…${npub.slice(-6)}` })}
        </Txt>
      ) : null}
      {problem ? (
        <Txt tone="hot" className="text-[12px]" accessibilityLiveRegion="polite">
          {problem}
        </Txt>
      ) : null}
    </View>
  );
}
