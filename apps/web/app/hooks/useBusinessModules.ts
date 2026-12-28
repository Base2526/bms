'use client';
import { useEffect, useState } from "react";
import { gql, useQuery } from "@apollo/client";
import { businessModulesAllow, effectiveBusinessModules, isBusinessModule, type BusinessModule } from "@/lib/bms/businessModuleCatalog";

// A query of its own on purpose: if this read fails, the menu falls back to showing everything
// instead of taking the sidebar's shared bootstrap query down with it.
export const Q_BUSINESS_MODULES = gql`
  query BmsBusinessModules {
    bmsBusinessModules {
      configured selected inUse effective accessAvailable accessEnforced accessModules
      deploymentMode branchPolicy branchPolicyEnforced
    }
  }
`;

type Raw = {
  configured: boolean; selected: string[]; inUse: string[]; effective: string[] | null;
  accessAvailable: boolean; accessEnforced: boolean; accessModules: string[];
  deploymentMode: "ONLINE_CLOUD" | "OFFLINE_LOCAL";
  branchPolicy: "MULTI_BRANCH" | "SINGLE_MAIN";
  branchPolicyEnforced: boolean;
};

const known = (values: readonly string[] | null | undefined): BusinessModule[] => (values ?? []).filter(isBusinessModule);

/** Pages wait for the modules before asking for reports, so a request that never answers must not hold them for ever. */
const MODULE_WAIT_MS = 8_000;

export function useBusinessModules() {
  const { data, loading, refetch } = useQuery<{ bmsBusinessModules: Raw | null }>(Q_BUSINESS_MODULES, {
    fetchPolicy: "cache-and-network",
    nextFetchPolicy: "cache-first",
    errorPolicy: "all",
  });
  const pending = loading && !data;
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (!pending) { setGaveUp(false); return; }
    const timer = window.setTimeout(() => setGaveUp(true), MODULE_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);
  const state = data?.bmsBusinessModules ?? null;
  const configured = state?.configured === true;
  const selected = known(state?.selected);
  const inUse = known(state?.inUse);
  const accessModules = known(state?.accessModules);
  const displayModules = configured && Array.isArray(state?.effective) ? known(state?.effective) : null;
  const effective = effectiveBusinessModules(displayModules, state?.accessEnforced === true, accessModules);
  return {
    /** Also false once the wait is over: from then on it is the same as a read that failed. */
    loading: pending && !gaveUp,
    refetch,
    /** false when the shop never chose and when the choice could not be read. */
    configured,
    available: state !== null,
    selected,
    inUse,
    /** null = do not filter anything. */
    effective,
    accessAvailable: state?.accessAvailable === true,
    accessEnforced: state?.accessEnforced === true,
    accessModules,
    /**
     * Will the server answer for a feature that needs any of these modules? One refused field turns
     * the whole GraphQL response into a 403, so ask before putting it in a query with other data.
     */
    allows: (...required: BusinessModule[]) => businessModulesAllow(state?.accessEnforced === true, accessModules, required),
    deploymentMode: state?.deploymentMode ?? "ONLINE_CLOUD",
    branchPolicy: state?.branchPolicy ?? "MULTI_BRANCH",
    branchPolicyEnforced: state?.branchPolicyEnforced === true,
  };
}
