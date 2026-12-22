const RESTOCK_NOTIFY_PATTERN = /(?:แจ้งเตือน|แจ้ง|บอก|ทัก|notify|notification|alert|let me know)/i;
const RESTOCK_AVAILABILITY_PATTERN = /(?:ของเข้า|มีของ|มีสินค้า|สินค้าเข้า|พร้อมขาย|stock|available|restock)/i;
const RESTOCK_NEGATION_PATTERN = /(?:ไม่ต้อง|ไม่เอา|ไม่ต้องการ|ไม่อยาก|อย่า|ห้าม|ยกเลิก|หยุด|don't|do not|never|stop|cancel|no\s+(?:alerts?|notifications?))/i;
const HYPOTHETICAL_OR_THIRD_PARTY_PATTERN = /(?:สมมติ(?:ว่า)?|hypothetically|what if|suppose(?:d)?|imagine|เพื่อน|คนอื่น|ทุกคน|ลูกค้า|พนักงาน|แฟน|คนรู้จัก|ให้(?:เขา|เธอ)|my friend|someone else|everyone|all (?:users|customers)|other people|customers?|staff)/i;
const DIRECT_RESTOCK_REQUEST_PATTERN = /(?:ช่วย.{0,16}(?:แจ้งเตือน|แจ้ง|บอก|ทัก)|(?:ขอให้|อยากให้|ต้องการให้|รบกวน|ฝาก).{0,24}(?:แจ้งเตือน|แจ้ง|บอก|ทัก)|(?:แจ้งเตือน|แจ้ง|บอก|ทัก)(?:ฉัน|ผม|เรา)|(?:แจ้งเตือน|แจ้ง|บอก|ทัก).{0,24}(?:ให้ด้วย|ด้วย|หน่อย|ที|นะ)|\bplease\b|\bcan you\b|\bcould you\b|\bwill you\b|\bi(?:'d| would) like you to\b|\bi want you to\b|\bnotify me\b|\balert me\b|\blet me know\b)/i;
const IMPERATIVE_RESTOCK_START = /^(?:please\s+)?(?:ช่วย)?(?:แจ้งเตือน|แจ้ง|บอก|ทัก)/i;
const QUESTION_PATTERN = /(?:ไหม|มั้ย|หรือเปล่า|หรือไม่|ได้ไหม|\?)/i;
const CAPABILITY_QUESTION_PATTERN = /(?:มี(?:ระบบ|บริการ|ฟีเจอร์)?|ร้านมี|ระบบ|บริการ|ฟีเจอร์|do you|does your|is there|are there).{0,48}(?:แจ้งเตือน|แจ้ง|บอก|ทัก|notify|alert|notification)/i;
const SHORT_AFFIRMATIVE_PATTERN = /^(?:ได้|ใช่|ตกลง|โอเค|เอา|ครับ|ค่ะ|คะ|yes|sure|ok)(?:ครับ|ค่ะ|คะ)?[.!\s]*$/i;
const EXPLICIT_OFFER_PATTERN = /(?:ต้องการ|อยากให้|ฝากคำขอ|ให้.{0,24}(?:ไหม|หรือไม่)|would you like|want me to|shall i|should i|if you'd like|if you want me to|request(?: a)? (?:restock )?notification)/i;
const NON_QUESTION_OFFER_PATTERN = /(?:if you'd like|if you want me to)/i;

/**
 * Only establish consent from a direct request in this message or a short affirmative
 * answer to an immediate assistant offer. Capability questions and refusals stay read-only.
 */
export function hasExplicitRestockConsent(message: string, previousAssistant = ""): boolean {
  const current = message.trim();
  if (!current || RESTOCK_NEGATION_PATTERN.test(current) || HYPOTHETICAL_OR_THIRD_PARTY_PATTERN.test(current)) return false;
  if (!RESTOCK_NOTIFY_PATTERN.test(current) || !RESTOCK_AVAILABILITY_PATTERN.test(current)) {
    if (!SHORT_AFFIRMATIVE_PATTERN.test(current)) return false;
  }

  if (SHORT_AFFIRMATIVE_PATTERN.test(current)) {
    return RESTOCK_NOTIFY_PATTERN.test(previousAssistant)
      && RESTOCK_AVAILABILITY_PATTERN.test(previousAssistant)
      && EXPLICIT_OFFER_PATTERN.test(previousAssistant)
      && (QUESTION_PATTERN.test(previousAssistant) || NON_QUESTION_OFFER_PATTERN.test(previousAssistant));
  }

  if (!RESTOCK_NOTIFY_PATTERN.test(current) || !RESTOCK_AVAILABILITY_PATTERN.test(current)) return false;
  if (CAPABILITY_QUESTION_PATTERN.test(current)) return false;
  if (QUESTION_PATTERN.test(current) && !DIRECT_RESTOCK_REQUEST_PATTERN.test(current)) return false;
  return DIRECT_RESTOCK_REQUEST_PATTERN.test(current) || IMPERATIVE_RESTOCK_START.test(current);
}
