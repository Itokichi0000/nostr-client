// Web 版・Mac アプリには EAS Update がない（Web は Vercel、Mac は desktop/update.sh で新しくなる）。appUpdates.ts と同じ形の空のもの
export async function checkForAppUpdate(): Promise<"none" | "fetched" | "unavailable"> {
  return "unavailable";
}

export function appUpdateLabel(): string {
  return "—";
}

export function AppUpdates() {
  return null;
}
