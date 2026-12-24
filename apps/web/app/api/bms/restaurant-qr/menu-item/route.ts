import { NextResponse, type NextRequest } from "next/server";
import { getRestaurantQrMenuItem } from "@/lib/bms/restaurantQrOrdering";
import { withRouteErrorLog } from "@/lib/log/routeError";
import {
  requireRestaurantQrRateLimit,
  restaurantQrError,
  restaurantQrPublicToken,
  restaurantQrSessionToken,
} from "../routeHelpers";
import { readSmallJson } from "@/lib/bms/webhookBody";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(req: NextRequest) {
  const limited = await requireRestaurantQrRateLimit(req, "menu-item", 60);
  if (limited) return limited;
  const body = await readSmallJson(req);
  if (!body) return NextResponse.json({ error: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" }, { status: 413 });
  try {
    return NextResponse.json(await getRestaurantQrMenuItem({
      sessionToken: restaurantQrSessionToken(req),
      publicToken: restaurantQrPublicToken(req),
      sku: typeof body.sku === "string" ? body.sku.trim() : "",
      size: typeof body.size === "string" ? body.size : null,
      packCode: typeof body.packCode === "string" ? body.packCode : null,
    }));
  } catch (error) {
    return restaurantQrError(error);
  }
}

export const POST = withRouteErrorLog("POST /api/bms/restaurant-qr/menu-item", handlePOST);
