/** Proven entry paths for an individual restaurant check line. */
export type RestaurantLineOrigin = "KIOSK" | "POS_STAFF" | "ONLINE_QR" | "UNKNOWN";
export type OrderOriginKind = "KIOSK_ONLY" | "POS_STAFF_ONLY" | "STAFF_BACKOFFICE_ONLY" | "ONLINE_ONLY" | "MIXED" | "MIXED_PARTIAL" | "PARTIAL" | "UNKNOWN";
