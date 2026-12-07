import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { openStoredFileStream } from "@/lib/storage";

export async function kioskAttractImageResponse(file: { relpath: string; size: number; checksum: string } | null) {
  if (!file) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    if (Number(file.size) <= 0 || Number(file.size) > 5 * 1024 * 1024) return NextResponse.json({ error: "not found" }, { status: 404 });
    const stream = await openStoredFileStream(file.relpath);
    const hash = createHash("sha256");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > Number(file.size) || size > 5 * 1024 * 1024) { stream.destroy(); return NextResponse.json({ error: "not found" }, { status: 404 }); }
      hash.update(buffer); chunks.push(buffer);
    }
    if (size !== Number(file.size) || hash.digest("hex") !== file.checksum)
      return NextResponse.json({ error: "not found" }, { status: 404 });
    const bytes = Buffer.concat(chunks, size);
    return new NextResponse(new Uint8Array(bytes), { headers: {
      "Content-Type": "image/webp", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'",
    } });
  } catch { return NextResponse.json({ error: "not found" }, { status: 404 }); }
}
