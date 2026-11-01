import { Tabs } from "expo-router/js-tabs";
import { Platform } from "react-native";

import { TabBar } from "@/components/TabBar";
import { useTheme } from "@/theme/ThemeProvider";

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        // Android は、Material のように 150ms でふわっと切り替える。iPhone は端末のタブと同じく、すぐ切り替える
        // （Web 版は、隠れたタブの一覧を止める作り（ListGuard）と重ならないよう、すぐ）
        animation: Platform.OS === "android" ? "fade" : "none",
        sceneStyle: { backgroundColor: colors.panel },
        // iPhone・Android：見ていないタブは描き直さない（一度開いた通知・DM・マイページが、反応の数・DM・名前が
        // 届くたびに裏で描き直していた）。開いたときに 1 回だけ追いつく
        freezeOnBlur: Platform.OS !== "web",
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="dm" />
      <Tabs.Screen name="alerts" />
      <Tabs.Screen name="me" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}
