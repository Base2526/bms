import type { JsonLdValue } from "@/lib/seoJsonLd";
import { headers } from "next/headers";

export default async function StructuredData({ id, data }: { id: string; data: JsonLdValue }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <script
      id={id}
      nonce={nonce}
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
