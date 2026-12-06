/** PW-304: seconds between checks, quick at first, then hourly, for two days in all. Pure, for the workflow. */
export function verifySchedule(): number[] {
  const out = [30, 60, 120, 300, 600, 900, 1800];
  let total = out.reduce((a, b) => a + b, 0);
  while (total + 3600 <= 48 * 3600) {
    out.push(3600);
    total += 3600;
  }
  return out;
}
