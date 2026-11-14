// バッジを作る・直す（NIP-58 の kind 30009）。名前・説明・絵（大きな絵 image と小さな絵 thumb、大きさつき）。
// 直すときは同じ d で出し直す（badges.ts の updateBadge が、リレーから取り直した本物の上に書く）
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { Button } from "@/components/Button";
import { Icon } from "@/components/icons/Icon";
import { toast } from "@/components/overlay/Toast";
import { TextField } from "@/components/TextField";
import { Txt } from "@/components/Txt";
import { feedback } from "@/lib/feedback";
import { usePrefs } from "@/lib/prefs";
import { stopIfSecret } from "@/lib/secretGuard";
import { pickMedia, uploadMedia, type UploadedMedia } from "@/lib/upload";
import { createBadge, updateBadge, type Badge, type BadgeArtInput } from "@/nostr/badges";
import { BadgeArt } from "./BadgeArt";
import { t } from "@/i18n";

const sizeOf = (m: UploadedMedia) => (m.width && m.height ? `${m.width}x${m.height}` : undefined);

export function BadgeForm({ initial, onDone, onCancel }: { initial?: Badge; onDone: (badge: Badge) => void; onCancel: () => void }) {
  const server = usePrefs((s) => s.mediaServer);
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  /** 選び直した絵（直すときに選ばなければ、前の絵のまま） */
  const [art, setArt] = useState<BadgeArtInput | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const editing = !!initial;
  const preview = art ? { image: art.image?.url, thumb: art.thumb?.url } : (initial ?? {});

  const pick = async () => {
    try {
      const img = (await pickMedia({ crop: [1, 1] })).find((m) => m.mime.startsWith("image/"));
      if (!img) return;
      setBusy(t("絵を置いています…"));
      const big = await uploadMedia(img, server, { aspect: 1, maxWidth: 1024 });
      // 小さな絵（一覧で使う）。Web 版は 256 四方に縮めて別に置く。iPhone・Android は同じ絵（縮める道具がないため）
      const small = Platform.OS === "web" ? await uploadMedia(img, server, { aspect: 1, maxWidth: 256 }).catch(() => big) : big;
      setArt({ image: { url: big.url, size: sizeOf(big) }, thumb: { url: small.url, size: sizeOf(small) } });
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (stopIfSecret(name, description)) return;
    setBusy(editing ? t("直しています…") : t("作っています…"));
    try {
      const badge = initial ? await updateBadge(initial.coord, name, description, art) : await createBadge(name, description, art);
      feedback.sent();
      toast(editing ? t("バッジを直しました") : t("バッジを作りました"));
      onDone(badge);
    } catch (e) {
      feedback.error();
      toast(e instanceof Error ? e.message : String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <View className="gap-[10px] rounded-[18px] border border-line bg-panel p-[14px]">
      <Txt round className="text-[15px]">
        {editing ? t("バッジを直す") : t("新しいバッジ")}
      </Txt>
      <View className="flex-row items-center gap-[12px]">
        <Pressable accessibilityRole="button" accessibilityLabel={t("バッジの絵を選ぶ")} onPress={pick} disabled={!!busy} className="items-center justify-center">
          <BadgeArt badge={preview} size={72} />
          <View className="absolute bottom-[-4px] right-[-4px] h-[26px] w-[26px] items-center justify-center rounded-full bg-accent">
            <Icon name="image-plus" size={13} tone="panel" />
          </View>
        </Pressable>
        <View className="flex-1 gap-[6px]">
          <TextField value={name} onChangeText={setName} placeholder={t("名前（例：のろし会 参加）")} accessibilityLabel={t("バッジの名前")} maxLength={60} />
          <Txt tone="sub" className="text-[11.5px]">
            {editing ? t("絵を押すと選び直せます（選ばなければ前の絵のまま）") : t("絵は正方形に切り取ります（なくてもかまいません）")}
          </Txt>
        </View>
      </View>
      <TextField
        value={description}
        onChangeText={setDescription}
        placeholder={t("説明（なくてもよい）")}
        accessibilityLabel={t("バッジの説明")}
        maxLength={500}
        multiline
        className="min-h-[64px]"
      />
      {editing ? (
        <Txt tone="sub" className="text-[11.5px] leading-[17px]">
          {t("直すと、もう贈った人・飾っている人のところでも新しい名前と絵に変わります（贈りものはそのまま）")}
        </Txt>
      ) : null}
      <View className="flex-row justify-end gap-[8px]">
        <Button label={t("やめる")} onPress={onCancel} disabled={!!busy} />
        <Button
          variant="primary"
          icon={editing ? "check" : "award"}
          label={busy ?? (editing ? t("この内容で直す") : t("作る"))}
          disabled={!!busy}
          onPress={() => void save()}
        />
      </View>
    </View>
  );
}
