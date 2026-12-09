/**
 * The plans' list prices, for the pages that quote them outside /pricing (its
 * structured data, the race pages). marketing-pages.test checks they match the
 * pricing cards exactly. Enterprise has no list price.
 */
export const OFFERS = [
  { name: 'Starter', price: '99' },
  { name: 'Growth', price: '299' },
] as const;

export function planPrice(name: string): string {
  const offer = OFFERS.find((o) => o.name === name);
  return offer ? `$${offer.price} a month` : 'priced for your program';
}
