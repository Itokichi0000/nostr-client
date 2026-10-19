import { Tabs } from "expo-router/js-tabs";

import { TabBar } from "@/components/TabBar";
import { useTheme } from "@/theme/ThemeProvider";

export default function TabsLayout() {
  const { colors } = useTheme();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        animation: "none",
        sceneStyle: { backgroundColor: colors.papier },
      }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="dm" />
      <Tabs.Screen name="alerts" />
      <Tabs.Screen name="me" />
    </Tabs>
  );
}
