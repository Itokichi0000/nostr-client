// 設定：ほかの端末・クライアントとそろえる NIP-51 の一覧（Amethyst・リスト）。
// - ミュート一覧（kind 10000）をそろえる（ミュートのまとまり）
// - ブックマークの初期を非公開に・人のリスト（ブックマークとリストのまとまり）
// - 検索のリレー（kind 10007）
// - 画像を置く Blossom サーバーの一覧（kind 10063。アップロードのまとまり）
import { NDKKind, normalizeRelayUrl } from "@nostr-dev-kit/ndk";
import { useProfileValue } from "@nostr-dev-kit/react";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { Avatar } from "@/components/Avatar";
import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { SEARCH_RELAYS } from "@/config/relays";
import { t } from "@/i18n";
import { Alert } from "@/lib/alert";
import { feedback } from "@/lib/feedback";
import { displayName } from "@/lib/format";
import { usePrefs } from "@/lib/prefs";
import { useCanSign } from "@/nostr/account";
import { usePreloadProfiles } from "@/nostr/directory";
import { cleanBlossomServer, publishBlossomServers, useBlossomList } from "@/nostr/blossomList";
import { useListPrefs, useMyLists, usePrivateBookmarks } from "@/nostr/lists";
import { changeMuteList, flushMuteSyncNow, retryMuteList, setMuteSyncOn, setMuteSyncPrivate, useMuteList, useMuteSync, type MuteItem } from "@/nostr/muteSync";
import { useMyPeopleLists } from "@/nostr/peopleLists";
import { publishSearchRelays, searchRelaysOf } from "@/nostr/searchRelays";
import { Block, ButtonRow, Card, ChoiceRow, Footnote, Row, RowLine, SwitchRow } from "./parts";
import { RelayListEditor, type EditableRelay } from "./RelayListEditor";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 一覧の人の行（カードの中。アイコン・名前・×） */
function ListedPerson({ pubkey, secret, onRemove }: { pubkey: string; secret: boolean; onRemove: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="min-h-[52px] flex-row items-center gap-[12px] px-[16px] py-[9px]">
      <RowLine inset={58} />
      <Avatar pubkey={pubkey} size={30} />
      <Txt className="min-w-0 flex-1 text-[15px]" numberOfLines={1}>
        {name}
      </Txt>
      {secret ? <Icon name="lock" size={14} tone="sub" /> : null}
      <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を一覧から外す", { name })} hitSlop={10} onPress={onRemove} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
        <Icon name="close" size={14} tone="sub" weight={2.4} />
      </Pressable>
    </View>
  );
}

/** ミュート一覧（kind 10000）をそろえる。ミュートのまとまりの下に出す */
export function MuteSyncSettings() {
  const canSign = useCanSign();
  const sync = useMuteSync();
  const list = useMuteList();
  const localWords = usePrefs((s) => s.mutedWords);
  const localPubkeys = usePrefs((s) => s.mutedPubkeys);
  const localThreads = usePrefs((s) => s.mutedThreads);
  const [busy, setBusy] = useState(false);

  const run = (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    fn()
      .then(() => {
        if (done) toast(done);
      })
      .catch((e: unknown) => {
        feedback.error();
        toast(errText(e), "error");
      })
      .finally(() => setBusy(false));
  };

  const remove = (item: MuteItem, what: string) =>
    Alert.alert(t("{what}を一覧から外しますか？", { what }), t("ほかの端末・クライアントと共有しているミュート一覧（NIP-51）を書き換えます。"), [
      { text: t("やめる"), style: "cancel" },
      {
        text: t("外す"),
        onPress: () => {
          // この端末のミュートにもあれば、一緒に外す（残すと、そろえるときにまた一覧に書いてしまう）
          const p = usePrefs.getState();
          if (item[0] === "word") {
            const w = p.mutedWords.find((x) => x.toLowerCase() === item[1].toLowerCase());
            if (w) p.removeMutedWord(w);
          } else if (item[0] === "p" && p.mutedPubkeys.includes(item[1])) p.toggleMutedPubkey(item[1]);
          else if (item[0] === "e" && p.mutedThreads.includes(item[1])) p.setThreadMuted([item[1]], false);
          run(() => changeMuteList([{ item, op: "remove" }]), t("一覧から外しました"));
        },
      },
    ]);

  const toggle = (on: boolean) => {
    if (on && !canSign) {
      feedback.error();
      toast(t("ミュート一覧は、署名方式でログインすると書けます"), "error");
      return;
    }
    run(() => setMuteSyncOn(on), on ? t("ミュート一覧とそろえました") : undefined);
  };

  // この端末にないもの（ほかの端末・クライアントで足したもの）だけを、ここに並べる（この端末のものは上に並んでいる）
  const localWordSet = new Set(localWords.map((w) => w.toLowerCase()));
  const words = list.words.filter((w) => !localWordSet.has(w));
  const people = list.pubkeys.filter((p) => !localPubkeys.includes(p));
  const threads = list.threads.filter((id) => !localThreads.includes(id));
  const privateCount = list.privateKeys.size;
  // 一覧だけにある人の名前を読んでおく
  usePreloadProfiles(people.slice(0, 100));
  const total = list.pubkeys.length + list.words.length + list.hashtags.length + list.threads.length;

  return (
    <Card
      title={t("ミュート一覧（NIP-51）")}
      footer={
        list.event
          ? t("いまのミュート一覧（NIP-51）：人 {p}・言葉 {w}・タグ {h}・会話 {c}（うち非公開 {x}）", {
              p: list.pubkeys.length,
              w: list.words.length,
              h: list.hashtags.length,
              c: list.threads.length,
              x: privateCount,
            })
          : t("まだミュート一覧（NIP-51）はありません。")
      }
      more={t("ミュートした人・言葉・通知を切った会話を、ミュート一覧（kind 10000）にも書きます。ほかの端末の Noroshi や Amethyst などでも同じミュートになります。期間つきのミュートはこの端末だけです。")}
    >
      <SwitchRow value={sync.on} onChange={toggle} label={t("ほかの端末・クライアントとそろえる")} hint={t("ミュートを、ミュート一覧にも書きます")} />
      {sync.on ? (
        <ChoiceRow
          label={t("一覧に書くとき")}
          options={[
            { id: "private" as const, label: t("非公開で書く"), desc: t("自分あてに暗号化するので、だれをミュートしたかはほかの人に見えません（署名アプリの確認が出ることがあります）") },
            { id: "public" as const, label: t("公開で書く"), desc: t("だれでも見られます。ほかの人が「ミュート一覧を借りる」で使えます") },
          ]}
          value={sync.private ? "private" : "public"}
          onChange={(v) => setMuteSyncPrivate(v === "private")}
        />
      ) : null}
      {list.locked ? (
        <Row
          icon="lock"
          tone="hot"
          label={list.error ? t("非公開の項目を読めませんでした") : t("非公開の項目をまだ読んでいません")}
          hint={list.error ?? undefined}
          right={canSign ? <Button size="sm" icon="lock" label={t("非公開の項目を読む")} onPress={retryMuteList} /> : undefined}
        />
      ) : null}
      {sync.pending > 0 ? (
        <Row
          label={sync.error ? t("まだ一覧に書けていない変更 {n} 件", { n: sync.pending }) : t("一覧に書いています… {n} 件", { n: sync.pending })}
          hint={sync.error ?? undefined}
          tone={sync.error ? "hot" : "fg"}
          right={<Button size="sm" label={sync.busy ? t("書いています…") : t("いま書く")} disabled={sync.busy || busy} onPress={() => run(flushMuteSyncNow)} />}
        />
      ) : null}
      {total > 0 && (words.length > 0 || people.length > 0 || threads.length > 0 || list.hashtags.length > 0) ? (
        <>
          <Block>
            <Txt tone="sub" className="text-[12.5px] font-bold">
              {t("一覧だけにあるミュート（ほかの端末・クライアントで足したもの）")}
            </Txt>
            {words.length > 0 || list.hashtags.length > 0 ? (
              <ButtonRow>
                {words.map((w) => (
                  <Button key={`w:${w}`} size="sm" icon={list.privateKeys.has(`word:${w}`) ? "lock" : undefined} label={`${w} ×`} accessibilityHint={t("押すと一覧から外します")} disabled={!canSign} onPress={() => remove(["word", w], t("「{w}」", { w }))} />
                ))}
                {list.hashtags.map((tag) => (
                  <Button key={`t:${tag}`} size="sm" icon="hash" label={`${tag} ×`} accessibilityHint={t("押すと一覧から外します")} disabled={!canSign} onPress={() => remove(["t", tag], `#${tag} `)} />
                ))}
              </ButtonRow>
            ) : null}
          </Block>
          {people.map((p) => (
            <ListedPerson key={p} pubkey={p} secret={list.privateKeys.has(`p:${p}`)} onRemove={() => remove(["p", p], t("この人"))} />
          ))}
          {threads.length > 0 ? (
            <Row
              label={t("通知を切った会話（一覧）：{n} 件", { n: threads.length })}
              right={
                <Button
                  size="sm"
                  label={t("すべて外す")}
                  disabled={!canSign || busy}
                  onPress={() => run(() => changeMuteList(threads.map((id) => ({ item: ["e", id] as MuteItem, op: "remove" as const }))), t("会話の通知をすべて戻しました"))}
                />
              }
            />
          ) : null}
        </>
      ) : null}
      {!canSign ? (
        <Block>
          <Footnote>{t("一覧を書き換えるには、署名方式でのログインが必要です（読むことはできます）。")}</Footnote>
        </Block>
      ) : null}
    </Card>
  );
}

/** ブックマークとリスト（新しいまとまり） */
export function ListsSettings() {
  const bookmarkPrivate = useListPrefs((s) => s.bookmarkPrivate);
  const setBookmarkPrivate = useListPrefs((s) => s.setBookmarkPrivate);
  const priv = usePrivateBookmarks();
  const { lists } = useMyPeopleLists();
  return (
    <>
      <Card title={t("ブックマーク")} footer={t("非公開のものは自分あてに暗号化して入れます。投稿の「⋯」→「そのほか」で、そのつど選ぶこともできます。")}>
        <SwitchRow value={bookmarkPrivate} onChange={setBookmarkPrivate} label={t("ブックマークを、はじめから非公開にする")} hint={t("何をブックマークしたか、ほかの人に見えません")} />
        <Row
          icon="lock"
          label={t("非公開のブックマーク")}
          value={priv.locked ? undefined : t("{n} 件", { n: priv.ids.length })}
          hint={priv.locked ? t("まだ読んでいません（署名方式でログインすると読めます）") : undefined}
        />
      </Card>
      <Card title={t("リスト")} footer={t("人のリスト（NIP-51）は、ほかのクライアントとそろいます。作ったリストは、ホームのフィードに足せます。")}>
        <Row icon="users" label={t("人のリスト")} value={t("{n} 個", { n: lists.length })} accessibilityLabel={t("人のリストを開く")} onPress={() => router.push("/lists")} />
      </Card>
    </>
  );
}

/** 検索のリレー（kind 10007） */
export function SearchRelaySettings() {
  const canSign = useCanSign();
  const list = useMyLists((s) => s.lists[NDKKind.SearchRelayList]);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const initial: EditableRelay[] = searchRelaysOf(list).map((url) => ({ url, marker: "both" }));
  return (
    <Card
      title={t("検索のリレー（kind 10007）")}
      footer={t("「さがす」と「キーワード通知」で、言葉で探す（NIP-50）ときに使うリレーです。")}
      more={t("一覧がないときは search.nos.today と nostr.wine を使います。") + (devMode ? t("（いまは開発リレーで探しています）") : "")}
    >
      <RelayListEditor
        initial={initial}
        withMarkers={false}
        canSign={canSign}
        suggestions={SEARCH_RELAYS}
        suggestedText={t("まだ公開していません。いま使っている検索のリレーを入れてあります。「署名して公開」を押すと、ほかのクライアントとそろいます。")}
        onPublish={async (relays) => {
          await publishSearchRelays(relays.map((r) => normalizeRelayUrl(r.url)));
          toast(t("検索のリレーの一覧を公開しました"));
        }}
      />
    </Card>
  );
}

/** 画像を置く Blossom サーバーの一覧（kind 10063）。アップロードのまとまりの下に出す */
export function BlossomListSettings() {
  const canSign = useCanSign();
  const mediaServer = usePrefs((s) => s.mediaServer);
  const setMediaServer = usePrefs((s) => s.setMediaServer);
  const { servers, event, ready } = useBlossomList();
  const [edited, setEdited] = useState<string[] | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // まだ一覧がなければ、設定のサーバーを入れた形で始める
  const draft = edited ?? (event ? servers : [mediaServer]);
  const dirty = edited !== null || (!event && ready);

  const add = () => {
    const url = cleanBlossomServer(/^https?:\/\//.test(input.trim()) ? input : `https://${input.trim()}`);
    if (!url) {
      feedback.error();
      toast(t("https:// から始まるサーバーの場所を入れてください"), "error");
      return;
    }
    if (!draft.includes(url)) setEdited([...draft, url]);
    setInput("");
  };

  const publish = async () => {
    setBusy(true);
    try {
      await publishBlossomServers(draft);
      // 一覧の先頭を、この端末のアップロード先にもする（そろえる）
      if (draft[0] && draft[0] !== mediaServer) setMediaServer(draft[0]);
      setEdited(null);
      feedback.sent();
      toast(t("Blossom サーバーの一覧を公開しました"));
    } catch (e) {
      feedback.error();
      Alert.alert(t("公開できませんでした"), errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={t("Blossom サーバーの一覧（kind 10063）")}
      footer={t("アップロードは、上のアップロード先のあと、この一覧の順に試します。")}
      more={t("ほかのクライアント（Amethyst など）も、この一覧を使います。")}
    >
      {!event && ready ? (
        <Block className="bg-soft">
          <Footnote tone="accent">{t("まだ公開していません。いまのアップロード先を入れてあります。")}</Footnote>
        </Block>
      ) : null}
      {draft.map((url, i) => (
        <View key={url} className="min-h-[50px] flex-row items-center gap-[10px] px-[16px] py-[8px]">
          <RowLine />
          <Txt tone={i === 0 ? "accent" : "sub"} className="w-[18px] text-[13px] font-bold">
            {i + 1}
          </Txt>
          <Txt className="min-w-0 flex-1 text-[14.5px]" numberOfLines={1}>
            {url.replace(/^https?:\/\//, "")}
          </Txt>
          {canSign && i > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("{url} をいちばん上にする", { url })} hitSlop={8} onPress={() => setEdited([url, ...draft.filter((u) => u !== url)])} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
              <Icon name="arrow-up" size={14} tone="sub" weight={2.4} />
            </Pressable>
          ) : null}
          {canSign ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("{name} を一覧から外す", { name: url })} hitSlop={8} onPress={() => setEdited(draft.filter((u) => u !== url))} className="h-[30px] w-[30px] items-center justify-center rounded-full bg-chip">
              <Icon name="close" size={14} tone="sub" weight={2.4} />
            </Pressable>
          ) : null}
        </View>
      ))}
      {event && servers[0] && servers[0] !== mediaServer && edited === null ? (
        <Row
          label={t("一覧のいちばん上は {url} です", { url: servers[0].replace(/^https?:\/\//, "") })}
          right={<Button size="sm" label={t("これをアップロード先にする")} onPress={() => setMediaServer(servers[0])} />}
        />
      ) : null}
      {canSign ? (
        <Block>
          <View className="flex-row items-center gap-[8px]">
            <View className="min-w-0 flex-1">
              <TextField
                value={input}
                onChangeText={setInput}
                placeholder="https://blossom.example"
                accessibilityLabel={t("足す Blossom サーバーの URL")}
                keyboardType="url"
                returnKeyType="done"
                onSubmitEditing={add}
              />
            </View>
            <Button label={t("＋ 追加")} variant="accent" onPress={add} />
          </View>
          <ButtonRow>
            <Button label={busy ? t("公開中…") : t("署名して公開")} variant="primary" disabled={!dirty || busy || draft.length === 0} onPress={() => void publish()} />
            {edited !== null ? <Button label={t("元に戻す")} disabled={busy} onPress={() => setEdited(null)} /> : null}
          </ButtonRow>
        </Block>
      ) : (
        <Block>
          <Footnote>{t("編集には署名方式でのログインが必要です。")}</Footnote>
        </Block>
      )}
    </Card>
  );
}
