import type { PosTranslator } from "@/i18n/posClient";

export type StockRuleCode =
  | "RECIPE_BASE_UNIT_MISMATCH" | "RECIPE_INCOMPLETE" | "RECIPE_INVALID_CONSUMPTION"
  | "MODIFIER_NEGATIVE_CONSUMPTION" | "MODIFIER_NOT_FOUND" | "MODIFIER_REQUIRES_RECIPE"
  | "MODIFIER_GROUP_MIN" | "MODIFIER_GROUP_MAX" | "MODIFIER_GROUP_SINGLE";
/** menu = dish name; detail = ingredient, option or group; limit = the number the rule allows. */
export type StockRuleParams = { menu: string; detail?: string; limit?: number };

/** Which dish, what is wrong and what the person at the counter can do about it. */
export function describeStockRule(code: StockRuleCode, params: StockRuleParams, posText: PosTranslator): string {
  const values = { v0: params.menu, v1: params.detail ?? "", v2: params.limit ?? "" };
  switch (code) {
    case "RECIPE_BASE_UNIT_MISMATCH":
      return posText("{v0}: ต้องขายครั้งละ {v2} หรือจำนวนที่หารด้วย {v2} ลงตัว เพราะสูตรแบ่ง {v1} ต่อหน่วยไม่ลงตัว — เปลี่ยนจำนวน หรือให้ผู้จัดการแก้สูตรที่หน้ารูปแบบสต็อก", values);
    case "RECIPE_INCOMPLETE":
      return posText("{v0}: ยังไม่มีสูตรที่เปิดใช้ — ให้ผู้จัดการเปิดใช้สูตรที่หน้ารูปแบบสต็อกก่อนขาย", values);
    case "RECIPE_INVALID_CONSUMPTION":
      return posText("{v0}: ตัวเลือก {v1} เอาวัตถุดิบออกหมดทั้งเมนู — เอาตัวเลือกออก หรือให้ผู้จัดการแก้ตัวเลือก", values);
    case "MODIFIER_NEGATIVE_CONSUMPTION":
      return posText("{v0}: ตัวเลือกที่เลือกลด {v1} มากกว่าที่สูตรใช้ — เอาตัวเลือกออก หรือให้ผู้จัดการแก้ตัวเลือก", values);
    case "MODIFIER_NOT_FOUND":
      return posText("{v0}: ตัวเลือก {v1} ถูกปิดหรือลบแล้ว — ลบรายการแล้วเลือกเมนูใหม่", values);
    case "MODIFIER_REQUIRES_RECIPE":
      return posText("{v0}: ตัวเลือก {v1} เปลี่ยนวัตถุดิบ แต่เมนูนี้ไม่ได้ใช้สูตร — เอาตัวเลือกออก หรือให้ผู้จัดการแก้ที่หน้ารูปแบบสต็อก", values);
    case "MODIFIER_GROUP_MIN":
      return posText("{v0}: ต้องเลือก “{v1}” อย่างน้อย {v2} อย่าง", values);
    case "MODIFIER_GROUP_MAX":
    case "MODIFIER_GROUP_SINGLE":
      return posText("{v0}: เลือก “{v1}” ได้ไม่เกิน {v2} อย่าง", values);
  }
}

/** The structured part of a refusal, when the server sent one this screen knows. */
export function stockRuleFrom(data: any, posText: PosTranslator): string | null {
  if (typeof data?.code !== "string" || typeof data?.params?.menu !== "string") return null;
  return describeStockRule(data.code as StockRuleCode, data.params, posText) ?? null;
}
