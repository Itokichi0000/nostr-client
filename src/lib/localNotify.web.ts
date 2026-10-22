// Web 版は端末の通知を予約しない（開いているあいだだけ、のろし便を上げる）
export async function scheduleLocal(_at: number, _title: string, _body: string, _url: string): Promise<string | null> {
  return null;
}

export async function cancelLocal(_id: string | undefined) {}
