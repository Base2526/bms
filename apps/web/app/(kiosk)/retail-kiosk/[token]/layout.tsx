import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "จอสั่งรับที่เคาน์เตอร์",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export default function RetailKioskLayout({ children }: { children: ReactNode }) {
  return <main>{children}</main>;
}
