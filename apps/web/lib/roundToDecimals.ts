/**
 * Rounds half away from zero at the given number of decimals.
 *
 * The exponent form keeps binary noise out: 139 - 48.52 is stored as 90.47999999999999
 * and has to read 90.48, and 1.005 has to read 1.01. Multiplying by 100 gets 1.005 wrong.
 */
export function roundToDecimals(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  // 15 significant digits is what a double holds reliably; the rest is noise from the subtraction.
  const [mantissa, exponent = "0"] = Math.abs(value).toPrecision(15).split("e");
  const scaled = Math.round(Number(`${mantissa}e${Number(exponent) + decimals}`));
  const rounded = Number(`${scaled}e${-decimals}`);
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}
