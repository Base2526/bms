'use client';
import { gql, useQuery } from "@apollo/client";
import { isBusinessModule, type BusinessModule } from "@/lib/bms/businessModuleCatalog";

// A query of its own on purpose: if this read fails, the menu falls back to showing everything
// instead of taking the sidebar's shared bootstrap query down with it.
export const Q_BUSINESS_MODULES = gql`
  query BmsBusinessModules {
    bmsBusinessModules { configured selected inUse effective }
  }
`;

type Raw = { configured: boolean; selected: string[]; inUse: string[]; effective: string[] | null };

const known = (values: readonly string[] | null | undefined): BusinessModule[] => (values ?? []).filter(isBusinessModule);

export function useBusinessModules() {
  const { data, loading, refetch } = useQuery<{ bmsBusinessModules: Raw | null }>(Q_BUSINESS_MODULES, {
    fetchPolicy: "cache-and-network",
    nextFetchPolicy: "cache-first",
    errorPolicy: "all",
  });
  const state = data?.bmsBusinessModules ?? null;
  const configured = state?.configured === true;
  return {
    loading: loading && !data,
    refetch,
    /** false when the shop never chose and when the choice could not be read. */
    configured,
    available: state !== null,
    selected: known(state?.selected),
    inUse: known(state?.inUse),
    /** null = do not filter anything. */
    effective: configured && Array.isArray(state?.effective) ? known(state?.effective) : null,
  };
}
