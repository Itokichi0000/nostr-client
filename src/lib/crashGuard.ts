// Web 版：ブラウザは捕まえていない例外でページを落とさないので、記録だけを持つ（crashGuard.native.ts を見る）
import { redactSecrets } from "./secretText";

export type RecordedError = { at: number; message: string; where: string };

const errors: RecordedError[] = [];

export function recordError(error: unknown) {
  const message = redactSecrets((error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 4000)).slice(0, 240);
  errors.push({ at: Date.now(), message, where: "" });
  if (errors.length > 12) errors.shift();
}

export function recentErrors(): RecordedError[] {
  return errors.slice();
}

export function clearRecordedErrors() {
  errors.length = 0;
}
