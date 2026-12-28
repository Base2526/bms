// app/api/auth/[...nextauth]/route.ts
import NextAuth from "next-auth";
import { authOptions } from "@/lib/auth/options";
import { withRouteErrorLog } from "@/lib/log/routeError";

const handler = NextAuth(authOptions);

// The wrapper forwards (request, { params }) untouched and returns NextAuth's own Response.
export const GET = withRouteErrorLog("GET /api/auth/[...nextauth]", handler);
export const POST = withRouteErrorLog("POST /api/auth/[...nextauth]", handler);
