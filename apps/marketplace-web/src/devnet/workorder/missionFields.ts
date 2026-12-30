/** Exact SPL display conversion. No floating point rounding of token inputs. */
export function tokenUnits(input: string): string {
  if (!/^(?:0|[1-9][0-9]?)(?:[.,][0-9]{1,6})?$/.test(input)) return '';
  const [whole, fraction = ''] = input.split(/[.,]/);
  const units = BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  return units > 0n && units <= 10_000_000n ? String(units) : '';
}

export function localDate(seconds: string): string {
  if (!seconds) return '';
  const date = new Date(Number(seconds) * 1000);
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function unixDate(input: string): string {
  const stamp = Date.parse(input);
  if (!Number.isFinite(stamp)) return '';
  const seconds = String(Math.floor(stamp / 1000));
  return localDate(seconds) === input ? seconds : '';
}
