const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));

/**
 * Smallest number of sold units whose ingredients are all whole numbers. Two bowls from three
 * eggs can only come back two at a time.
 */
export function divisibleReturnStep(soldUnits: number, stockQuantities: number[]): number {
  return stockQuantities.reduce((step, qty) => {
    const own = soldUnits / gcd(soldUnits, qty);
    return step / gcd(step, own) * own;
  }, 1);
}
