// The price of a bitcoin in dollars, for showing what an amount is worth beside it. It is only
// ever a figure to read: nothing is built, checked or sent from it. Fetched from a public price
// index while the app is open, on networks whose coins are worth something to compare (never
// regtest, which is a private chain); with no price, the app shows bitcoin alone.
import { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { formatBtc } from './theme';

const SOURCE = 'https://mempool.space/api/v1/prices';
const EVERY_MS = 5 * 60_000;

export function usePrice(enabled: boolean): number | null {
  const [price, setPrice] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) { setPrice(null); return; }
    let live = true, last = 0;
    const read = async () => {
      if (Date.now() - last < 60_000) return;
      last = Date.now();
      try {
        const response = await fetch(SOURCE);
        const dollars = response.ok ? Number((await response.json()).USD) : NaN;
        if (live && Number.isFinite(dollars) && dollars > 0) setPrice(dollars);
      } catch { /* No price: amounts stay in bitcoin. */ }
    };
    void read();
    const timer = setInterval(() => void read(), EVERY_MS);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void read(); });
    return () => { live = false; clearInterval(timer); subscription.remove(); };
  }, [enabled]);
  return price;
}

// An amount of bitcoin in dollars, like "$1,234.56". Empty when there is no price to go by.
export const dollars = (sats: number, price: number | null) => price === null ? ''
  : (Math.abs(sats) / 100_000_000 * price).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

// How amounts are shown: in bitcoin, in sats, or in dollars. One choice for the whole app, changed
// by tapping the balance at the head of a screen.
export type Unit = 'btc' | 'sats' | 'usd';

// Amounts in the chosen unit. `main` is the amount as chosen; `other` is the same amount the other
// way, to sit beside it: dollars beside bitcoin or sats, bitcoin beside dollars. With no price
// there are no dollars: a dollar choice shows bitcoin, and `other` is empty.
export function amounts(unit: Unit, price: number | null) {
  const shown: Unit = unit === 'usd' && price === null ? 'btc' : unit;
  const bitcoin = (sats: number) => `₿${formatBtc(Math.abs(sats))}`;
  const plain = (sats: number) => shown === 'usd' ? dollars(sats, price) : shown === 'sats' ? `${Math.abs(sats).toLocaleString('en-US')} sats` : bitcoin(sats);
  return {
    unit: shown,
    main: plain,
    // With its sign, for money coming in or going out.
    signed: (sats: number) => `${sats < 0 ? '−' : '+'}${plain(sats)}`,
    other: (sats: number) => shown === 'usd' ? bitcoin(sats) : dollars(sats, price),
  };
}
export const AmountContext = createContext(amounts('btc', null));
export const useAmounts = () => useContext(AmountContext);
