import { ComingSoon } from "@/components/ComingSoon";

export default function DmScreen() {
  return (
    <ComingSoon
      file="dm.enc"
      status="■ NIP-17"
      title="Messages"
      sub="メッセージ"
      phase={3}
      note="NIP-17 の暗号化 DM の送受信は、フェーズ3で追加します。"
    />
  );
}
