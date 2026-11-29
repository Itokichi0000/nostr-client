// 鍵を暗号化するパスワード（NIP-49 ncryptsec）の強さの目安。長さと、まぜた文字の種類だけで見る（辞書は使わない）

export type PasswordStrength = "short" | "weak" | "fair" | "strong";

/** 文字の種類（小文字・大文字・数字・記号やほかの文字）の数 */
function classes(pw: string): number {
  let n = 0;
  if (/[a-z]/.test(pw)) n++;
  if (/[A-Z]/.test(pw)) n++;
  if (/[0-9]/.test(pw)) n++;
  if (/[^a-zA-Z0-9]/.test(pw)) n++;
  return n;
}

export function passwordStrength(pw: string, min: number): PasswordStrength {
  const len = [...pw].length;
  if (len < min) return "short";
  const unique = new Set(pw).size;
  // 同じ文字のくり返し・1 種類の文字だけは弱い
  if (unique < Math.ceil(len / 2) || (classes(pw) < 2 && len < 20)) return "weak";
  if (len >= 20 || (len >= 16 && classes(pw) >= 2)) return "strong";
  return "fair";
}
