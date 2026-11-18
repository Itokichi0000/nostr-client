// プロフィール（ProfileView）と、遊びのカード（registry.ts）のつなぎ
import { usePlayCheck } from "@/lib/play/flags";
import "./index";
import { profileCards } from "./registry";

/** オンの遊び機能のカードを、順に並べる（なければ何も出さない） */
export function ProfilePlayCards({ pubkey, isMe }: { pubkey: string; isMe: boolean }) {
  const playOn = usePlayCheck();
  const cards = profileCards().filter((c) => playOn(c.flag) && (c.mine === "only" ? isMe : c.mine === "never" ? !isMe : true));
  if (cards.length === 0) return null;
  return (
    <>
      {cards.map(({ id, Card }) => (
        <Card key={id} pubkey={pubkey} isMe={isMe} />
      ))}
    </>
  );
}
