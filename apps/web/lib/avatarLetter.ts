// A Thai name can start with a vowel sign that is written before its consonant ("เจ้าของร้าน").
// On its own that sign says nothing, so the letter is the first consonant after it.
const FIRST_LETTER = /(?![\u0E40-\u0E44])[\p{L}\p{N}]/u;

/** The letter drawn for someone without a picture: from the name, or the email when there is no name. */
export function avatarLetter(name?: string | null, email?: string | null): string | null {
  const letter = FIRST_LETTER.exec(name ?? "")?.[0] ?? FIRST_LETTER.exec(email ?? "")?.[0];
  return letter ? letter.toUpperCase() : null;
}
