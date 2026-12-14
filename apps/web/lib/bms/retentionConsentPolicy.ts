/** Exact, reviewed LINE opt-in exchange. A staff assertion alone never grants consent. */
export const RETENTION_MARKETING_CONSENT_POLICY = {
  // v1 was staff-asserted. Only v2 has a server-verified invitation and reply.
  version: "marketing-v2",
  prompts: [
    'ร้านนี้ขออนุญาตส่งข้อความการตลาดผ่าน LINE คุณยกเลิกได้ทุกเมื่อด้วยลิงก์ในข้อความ โปรดตอบ "ยินยอมรับข้อความการตลาดจากร้านนี้" หากยินยอม',
    'May this shop send you marketing messages on LINE? You can opt out at any time using the link in each message. Reply "I agree to receive marketing messages from this shop" if you agree.',
  ],
  replies: [
    "ยินยอมรับข้อความการตลาดจากร้านนี้",
    "I agree to receive marketing messages from this shop",
  ],
} as const;
