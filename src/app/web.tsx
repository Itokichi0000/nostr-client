// Web：Nostr に置かれたサイト（nsite）を探して開く
import { ScreenFrame } from "@/components/ScreenFrame";
import { SiteList } from "@/components/web/SiteList";
import { Window } from "@/components/Window";
import { goBack } from "@/lib/nav";

export default function WebScreen() {
  return (
    <ScreenFrame>
      <Window title="Web" onClose={goBack}>
        <SiteList />
      </Window>
    </ScreenFrame>
  );
}
