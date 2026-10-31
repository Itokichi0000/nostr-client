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

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { SwitchFace } from "@/components/motion";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { SEARCH_RELAYS } from "@/config/relays";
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
import { Group, Note } from "./parts";
import { RelayListEditor, type EditableRelay } from "./RelayListEditor";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Switch({ value, onChange, label, hint }: { value: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => {
        feedback.tap();
        onChange(!value);
      }}
      className="min-h-[36px] flex-row items-center justify-between gap-[12px]"
    >
      <View className="flex-1 gap-[2px]">
        <Txt className="text-[15px]">{label}</Txt>
        {hint ? (
          <Txt tone="sub" className="text-[12px] leading-[17px]">
            {hint}
          </Txt>
        ) : null}
      </View>
      <SwitchFace on={value} />
    </Pressable>
  );
}

/** 一覧の人の行（名前と ×） */
function ListedPerson({ pubkey, secret, onRemove }: { pubkey: string; secret: boolean; onRemove: () => void }) {
  const profile = useProfileValue(pubkey);
  const name = displayName(profile, pubkey);
  return (
    <View className="flex-row items-center gap-[8px]">
      {secret ? <Icon name="lock" size={13} tone="sub" /> : null}
      <Txt className="flex-1 text-[13px]" numberOfLines={1}>
        {name}
      </Txt>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name} を一覧から外す`} hitSlop={10} onPress={onRemove}>
        <Icon name="close" size={16} tone="sub" />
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
    Alert.alert(`${what}を一覧から外しますか？`, "ほかの端末・クライアントと共有しているミュート一覧（NIP-51）を書き換えます。", [
      { text: "やめる", style: "cancel" },
      {
        text: "外す",
        onPress: () => {
          // この端末のミュートにもあれば、一緒に外す（残すと、そろえるときにまた一覧に書いてしまう）
          const p = usePrefs.getState();
          if (item[0] === "word") {
            const w = p.mutedWords.find((x) => x.toLowerCase() === item[1].toLowerCase());
            if (w) p.removeMutedWord(w);
          } else if (item[0] === "p" && p.mutedPubkeys.includes(item[1])) p.toggleMutedPubkey(item[1]);
          else if (item[0] === "e" && p.mutedThreads.includes(item[1])) p.setThreadMuted([item[1]], false);
          run(() => changeMuteList([{ item, op: "remove" }]), "一覧から外しました");
        },
      },
    ]);

  const toggle = (on: boolean) => {
    if (on && !canSign) {
      feedback.error();
      toast("ミュート一覧は、署名方式でログインすると書けます", "error");
      return;
    }
    run(() => setMuteSyncOn(on), on ? "ミュート一覧とそろえました" : undefined);
  };

  // この端末にないもの（ほかの端末・クライアントで足したもの）だけを、ここに並べる（この端末のものは上に並んでいる）
  const localWordSet = new Set(localWords.map((w) => w.toLowerCase()));
  const words = list.words.filter((w) => !localWordSet.has(w));
  const people = list.pubkeys.filter((p) => !localPubkeys.includes(p));
  const threads = list.threads.filter((t) => !localThreads.includes(t));
  const privateCount = list.privateKeys.size;
  // 一覧だけにある人の名前を読んでおく
  usePreloadProfiles(people.slice(0, 100));
  const total = list.pubkeys.length + list.words.length + list.hashtags.length + list.threads.length;

  return (
    <Group title="ほかの端末・クライアントとそろえる" icon="globe">
      <Txt round className="text-[15px]">
        ミュート一覧（NIP-51）
      </Txt>
      <Switch
        value={sync.on}
        onChange={toggle}
        label="ほかの端末・クライアントとそろえる"
        hint="ミュートした人・言葉・通知を切った会話を、ミュート一覧（kind 10000）にも書きます。ほかの端末の Noroshi や Amethyst などでも同じミュートになります。期間つきのミュートはこの端末だけです"
      />
      {sync.on ? (
        <View className="gap-[6px]">
          <Txt className="text-[13.5px]">一覧に書くとき</Txt>
          <View className="flex-row flex-wrap gap-[6px]">
            <Button
              size="sm"
              icon="lock"
              label="非公開で書く"
              variant={sync.private ? "selected" : "outline"}
              accessibilityState={{ selected: sync.private }}
              onPress={() => setMuteSyncPrivate(true)}
            />
            <Button
              size="sm"
              icon="eye"
              label="公開で書く"
              variant={!sync.private ? "selected" : "outline"}
              accessibilityState={{ selected: !sync.private }}
              onPress={() => setMuteSyncPrivate(false)}
            />
          </View>
          <Note>
            {sync.private
              ? "非公開：自分あてに暗号化して書くので、だれをミュートしたかはほかの人に見えません（署名アプリの確認が出ることがあります）"
              : "公開：だれでも見られます。ほかの人が「ミュート一覧を借りる」で使えます"}
          </Note>
        </View>
      ) : null}
      <Note>
        {list.event
          ? `いまの一覧：人 ${list.pubkeys.length}・言葉 ${list.words.length}・タグ ${list.hashtags.length}・会話 ${list.threads.length}（うち非公開 ${privateCount}）`
          : "まだミュート一覧はありません"}
      </Note>
      {list.locked ? (
        <View className="flex-row flex-wrap items-center gap-[8px]">
          <Note tone="hot">{list.error ? `非公開の項目を読めませんでした（${list.error}）` : "非公開の項目をまだ読んでいません"}</Note>
          {canSign ? <Button size="sm" icon="lock" label="非公開の項目を読む" onPress={retryMuteList} /> : null}
        </View>
      ) : null}
      {sync.pending > 0 ? (
        <View className="flex-row flex-wrap items-center gap-[8px]">
          <Note tone={sync.error ? "hot" : "sub"}>{sync.error ? `まだ一覧に書けていない変更 ${sync.pending} 件（${sync.error}）` : `一覧に書いています… ${sync.pending} 件`}</Note>
          <Button size="sm" label={sync.busy ? "書いています…" : "いま書く"} disabled={sync.busy || busy} onPress={() => run(flushMuteSyncNow)} />
        </View>
      ) : null}
      {total > 0 && (words.length > 0 || people.length > 0 || threads.length > 0 || list.hashtags.length > 0) ? (
        <View className="gap-[8px]">
          <Txt tone="sub" className="pt-[2px] text-[12px] font-bold">
            一覧だけにあるミュート（ほかの端末・クライアントで足したもの）
          </Txt>
          {words.length > 0 || list.hashtags.length > 0 ? (
            <View className="flex-row flex-wrap gap-[6px]">
              {words.map((w) => (
                <Button key={`w:${w}`} size="sm" icon={list.privateKeys.has(`word:${w}`) ? "lock" : undefined} label={`${w} ×`} accessibilityHint="押すと一覧から外します" disabled={!canSign} onPress={() => remove(["word", w], `「${w}」`)} />
              ))}
              {list.hashtags.map((t) => (
                <Button key={`t:${t}`} size="sm" icon="hash" label={`${t} ×`} accessibilityHint="押すと一覧から外します" disabled={!canSign} onPress={() => remove(["t", t], `#${t} `)} />
              ))}
            </View>
          ) : null}
          {people.map((p) => (
            <ListedPerson key={p} pubkey={p} secret={list.privateKeys.has(`p:${p}`)} onRemove={() => remove(["p", p], "この人")} />
          ))}
          {threads.length > 0 ? (
            <View className="flex-row items-center gap-[8px]">
              <Txt className="flex-1 text-[13.5px]">{`通知を切った会話（一覧）：${threads.length} 件`}</Txt>
              <Button
                size="sm"
                label="すべて外す"
                disabled={!canSign || busy}
                onPress={() => run(() => changeMuteList(threads.map((id) => ({ item: ["e", id] as MuteItem, op: "remove" as const }))), "会話の通知をすべて戻しました")}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {!canSign ? <Note>一覧を書き換えるには、署名方式でのログインが必要です（読むことはできます）。</Note> : null}
    </Group>
  );
}

/** ブックマークとリスト（新しいまとまり） */
export function ListsSettings() {
  const bookmarkPrivate = useListPrefs((s) => s.bookmarkPrivate);
  const setBookmarkPrivate = useListPrefs((s) => s.setBookmarkPrivate);
  const priv = usePrivateBookmarks();
  const { lists } = useMyPeopleLists();
  return (
    <Group title="ブックマークとリスト" icon="bookmark">
      <Switch
        value={bookmarkPrivate}
        onChange={setBookmarkPrivate}
        label="ブックマークを、はじめから非公開にする"
        hint="「ブックマーク」を押したとき、自分あてに暗号化して入れます（ほかの人には、何をブックマークしたか見えません）。投稿の「⋯」→「そのほか」で、そのつど選ぶこともできます"
      />
      <Note>{priv.locked ? "非公開のブックマークをまだ読んでいません（署名方式でログインすると読めます）" : `非公開のブックマーク：${priv.ids.length} 件`}</Note>
      <View className="flex-row items-center gap-[8px]">
        <Txt className="flex-1 text-[13.5px]">{`人のリスト：${lists.length} 個`}</Txt>
        <Button size="sm" icon="users" label="人のリストを開く" onPress={() => router.push("/lists")} />
      </View>
      <Note>人のリスト（NIP-51）は、ほかのクライアントとそろいます。作ったリストは、ホームのフィードに足せます。</Note>
    </Group>
  );
}

/** 検索のリレー（kind 10007） */
export function SearchRelaySettings() {
  const canSign = useCanSign();
  const list = useMyLists((s) => s.lists[NDKKind.SearchRelayList]);
  const devMode = usePrefs((s) => s.relayMode === "dev");
  const initial: EditableRelay[] = searchRelaysOf(list).map((url) => ({ url, marker: "both" }));
  return (
    <Group title="検索のリレー（kind 10007）" icon="search">
      <RelayListEditor
        initial={initial}
        withMarkers={false}
        canSign={canSign}
        suggestions={SEARCH_RELAYS}
        suggestedText="まだ公開していません。いま使っている検索のリレーを入れてあります。「署名して公開」を押すと、ほかのクライアントとそろいます。"
        onPublish={async (relays) => {
          await publishSearchRelays(relays.map((r) => normalizeRelayUrl(r.url)));
          toast("検索のリレーの一覧を公開しました");
        }}
      />
      <Note>
        「さがす」と「キーワード通知」で、言葉で探す（NIP-50）ときに使うリレーです。一覧がないときは search.nos.today と nostr.wine を使います。
        {devMode ? "（いまは開発リレーで探しています）" : ""}
      </Note>
    </Group>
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
      toast("https:// から始まるサーバーの場所を入れてください", "error");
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
      toast("Blossom サーバーの一覧を公開しました");
    } catch (e) {
      feedback.error();
      Alert.alert("公開できませんでした", errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group title="Blossom サーバーの一覧（kind 10063）" icon="server">
      {!event && ready ? <Note tone="accent">まだ公開していません。いまのアップロード先を入れてあります。</Note> : null}
      {draft.map((url, i) => (
        <View key={url} className="flex-row items-center gap-[8px]">
          <Txt tone={i === 0 ? "accent" : "fg"} className="w-[18px] text-[12px] font-bold">
            {i + 1}
          </Txt>
          <Txt className="flex-1 text-[13px]" numberOfLines={1}>
            {url.replace(/^https?:\/\//, "")}
          </Txt>
          {canSign && i > 0 ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`${url} をいちばん上にする`} hitSlop={8} onPress={() => setEdited([url, ...draft.filter((u) => u !== url)])}>
              <Icon name="arrow-up" size={15} tone="sub" />
            </Pressable>
          ) : null}
          {canSign ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`${url} を一覧から外す`} hitSlop={8} onPress={() => setEdited(draft.filter((u) => u !== url))}>
              <Icon name="close" size={16} tone="sub" />
            </Pressable>
          ) : null}
        </View>
      ))}
      {event && servers[0] && servers[0] !== mediaServer && edited === null ? (
        <View className="flex-row flex-wrap items-center gap-[8px]">
          <Note>{`一覧のいちばん上は ${servers[0].replace(/^https?:\/\//, "")} です。`}</Note>
          <Button size="sm" label="これをアップロード先にする" onPress={() => setMediaServer(servers[0])} />
        </View>
      ) : null}
      {canSign ? (
        <>
          <TextField
            value={input}
            onChangeText={setInput}
            placeholder="https://blossom.example"
            accessibilityLabel="足す Blossom サーバーの URL"
            keyboardType="url"
            returnKeyType="done"
            onSubmitEditing={add}
          />
          <View className="flex-row flex-wrap gap-[6px]">
            <Button label="＋ 追加" onPress={add} />
            <Button label={busy ? "公開中…" : "署名して公開"} variant="accent" disabled={!dirty || busy || draft.length === 0} onPress={() => void publish()} />
            {edited !== null ? <Button label="元に戻す" disabled={busy} onPress={() => setEdited(null)} /> : null}
          </View>
        </>
      ) : (
        <Note>編集には署名方式でのログインが必要です。</Note>
      )}
      <Note>アップロードは、上のアップロード先のあと、この一覧の順に試します。ほかのクライアント（Amethyst など）も、この一覧を使います。</Note>
    </Group>
  );
}
