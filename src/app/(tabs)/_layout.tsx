import { TabList, TabSlot, TabTrigger, Tabs } from "expo-router/ui";

import { TabBar, TabButton } from "@/components/TabBar";

const TABS = [
  { name: "index", href: "/", no: "01", label: "Feed", caption: "ホーム" },
  { name: "dm", href: "/dm", no: "02", label: "DM", caption: "メッセージ" },
  { name: "alerts", href: "/alerts", no: "03", label: "Alerts", caption: "通知" },
  { name: "me", href: "/me", no: "04", label: "Me", caption: "プロフィール" },
] as const;

/** 下部メニュー4つ（01 Feed・02 DM・03 Alerts・04 Me） */
export default function TabsLayout() {
  return (
    <Tabs>
      <TabSlot />
      <TabList asChild>
        <TabBar>
          {TABS.map((tab, i) => (
            <TabTrigger key={tab.name} name={tab.name} href={tab.href} asChild>
              <TabButton no={tab.no} label={tab.label} caption={tab.caption} first={i === 0} />
            </TabTrigger>
          ))}
        </TabBar>
      </TabList>
    </Tabs>
  );
}
