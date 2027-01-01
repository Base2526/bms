// A Thai name can start with a vowel sign that is written before its consonant ("เจ้าของร้าน").
// On its own that sign says nothing, so the letter is the first consonant after it.
const FIRST_LETTER = /(?![\u0E40-\u0E44])[\p{L}\p{N}]/u;

/** The letter drawn for someone without a picture: from the name, or the email when there is no name. */
export function avatarLetter(name?: string | null, email?: string | null): string | null {
  const letter = FIRST_LETTER.exec(name ?? "")?.[0] ?? FIRST_LETTER.exec(email ?? "")?.[0];
  return letter ? letter.toUpperCase() : null;
}

/** White text is readable on every one of these (4.5:1 or more). No red: it reads as an error. */
export const AVATAR_COLORS = [
  "#1d4ed8", "#0e7490", "#15803d", "#4d7c0f", "#c2410c", "#be185d", "#7e22ce", "#475569",
] as const;

/** The same person always gets the same colour, without storing it. Two people may share one. */
export function avatarColor(userId: string | number): string {
  let hash = 0;
  for (const char of String(userId)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}
