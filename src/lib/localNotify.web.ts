// 端末のローカル通知の Web 版（ブラウザ・Mac アプリ）：何もしない。ブラウザは、閉じているあいだに決めた時刻の通知を出せない。
// 開いているあいだは「通知」の一覧に出て、Mac アプリは見ていないあいだ Mac の通知が出る（components/DesktopIntegration.tsx）
export async function scheduleLocalNotice(_key: string, _at: number, _title: string, _body: string, _eventId?: string, _opts?: { path?: string; ask?: boolean }): Promise<boolean> {
  return false;
}

export function cancelLocalNotice(_key: string) {}
