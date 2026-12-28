import LoginClient from "@/components/auth/LoginClient";
import { safeInternalRedirectPath } from "@/lib/safeRedirect";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  return <LoginClient nextPath={safeInternalRedirectPath(typeof next === "string" ? next : null, "/")} />;
}
