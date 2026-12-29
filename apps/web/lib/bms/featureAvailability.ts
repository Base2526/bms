import type { PackageFeature } from "./featurePolicy";

/**
 * Whether this deployment really delivers scheduled reports. Nothing sends them until a cron owner runs
 * `report-digest`, so the default is off and every surface that advertises the feature reads this one switch.
 * It never changes an entitlement: shops keep their plan rights, saved schedules and test sends either way.
 */
export function reportScheduleAvailable(): boolean {
  return process.env.BMS_REPORT_SCHEDULE_AVAILABLE?.trim().toLowerCase() === "true";
}

/** Plan features that must not be advertised as working on this deployment. */
export function unavailablePlanFeatures(): PackageFeature[] {
  return reportScheduleAvailable() ? [] : ["REPORT_SCHEDULE"];
}
