import "server-only";

import { restaurantKioskDeviceScope } from "./restaurantKioskDevices";
import { retailKioskDeviceScope } from "./retailKioskDevices";

export type KioskDeviceIdentity = {
  tenantId: string; locationId: string; deviceId: string; workflow: "restaurant" | "retail";
};

/** The same credential shape serves two device tables; which one holds it decides the workflow. */
export async function kioskDeviceIdentity(credential: string): Promise<KioskDeviceIdentity | null> {
  const restaurant = await restaurantKioskDeviceScope(credential);
  if (restaurant) return { ...restaurant, workflow: "restaurant" };
  const retail = await retailKioskDeviceScope(credential);
  return retail ? { ...retail, workflow: "retail" } : null;
}
