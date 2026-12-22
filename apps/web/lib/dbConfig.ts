/** Check at connection time so Next can build without runtime credentials. */
export function requireProductionDatabaseConfig(): void {
  if (process.env.NODE_ENV !== "production") return;
  for (const name of ["POSTGRES_HOST", "POSTGRES_DB", "POSTGRES_USER", "POSTGRES_PASSWORD"] as const) {
    if (!process.env[name]?.trim()) throw new Error(`${name} is required in production`);
  }
}

export function databaseEnv(name: "POSTGRES_HOST" | "POSTGRES_DB" | "POSTGRES_USER" | "POSTGRES_PASSWORD", devFallback: string): string | undefined {
  const value = process.env[name];
  return value?.trim() ? value : (process.env.NODE_ENV === "production" ? undefined : devFallback);
}
