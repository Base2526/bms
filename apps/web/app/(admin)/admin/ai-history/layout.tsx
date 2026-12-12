import { GraphQLError } from "graphql/error";
import { redirect } from "next/navigation";
import { authorizeAdminRoute } from "@/lib/bms/adminRouteAuth";
import { requireAiRequestHistoryAdmin } from "@/lib/bms/aiRequestHistory";

export default async function AiHistoryLayout({ children }: { children: React.ReactNode }) {
  const auth = await authorizeAdminRoute(null);
  if (!auth.ok) redirect(auth.status === 401 ? "/admin/login" : "/admin");
  try {
    await requireAiRequestHistoryAdmin(auth.ctx);
  } catch (error) {
    if (error instanceof GraphQLError && error.extensions?.code === "FORBIDDEN") redirect("/admin");
    throw error;
  }
  return children;
}
