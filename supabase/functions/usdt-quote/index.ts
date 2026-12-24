// USDT (TRC20) payments for international buyers.
// Converts an order's KES total to USDT with a live USD/KES rate (USDT is pegged to 1 USD)
// and returns the TRC20 deposit address. The quote is stored on the order so the amount
// does not change while the customer is paying.
//
// Secrets (supabase secrets set ...): USDT_TRC20_ADDRESS (the TRON wallet address that receives USDT)
// Deploy with:  supabase functions deploy usdt-quote
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Rate in KES for 1 USD (≈ 1 USDT). Free, no key needed.
let rateCache: { rate: number; at: number } | null = null;
async function kesPerUsd(): Promise<number> {
  if (rateCache && Date.now() - rateCache.at < 60_000) return rateCache.rate;
  const r = await fetch('https://open.er-api.com/v6/latest/USD');
  const j = await r.json();
  const rate = Number(j?.rates?.KES);
  if (!r.ok || j?.result !== 'success' || !(rate > 0)) throw new Error('RATE_UNAVAILABLE');
  rateCache = { rate, at: Date.now() };
  return rate;
}

// Round up to 2 decimals so the seller is never short by a fraction of a cent.
const toUsdt = (kes: number, rate: number) => Math.ceil((kes / rate) * 100) / 100;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));

    const address = (Deno.env.get('USDT_TRC20_ADDRESS') ?? '').trim();
    const addressOk = /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address);

    // Public preview: the live rate and the deposit address, no order needed.
    if (body?.rateOnly) {
      const rate = await kesPerUsd();
      return json(addressOk ? { ok: true, rate, address } : { ok: true, rate });
    }

    const { ref, phone } = body ?? {};
    if (!addressOk) return json({ error: 'CRYPTO_NOT_CONFIGURED' }, 503);

    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: o } = await sb.from('orders')
      .select('ref,phone,total,status,payment_method,crypto_amount,crypto_rate').eq('ref', ref).maybeSingle();
    if (!o || o.phone !== String(phone).replace(/\s/g, '')) return json({ error: 'ORDER_NOT_FOUND' }, 404);
    if (o.status !== 'pending') return json({ error: 'ORDER_NOT_PENDING' }, 409);
    if (o.payment_method !== 'usdt') return json({ error: 'METHOD_NOT_SUPPORTED' }, 400);

    let usdt = Number(o.crypto_amount);
    let rate = Number(o.crypto_rate);
    if (!(usdt > 0) || !(rate > 0)) {
      rate = await kesPerUsd();
      usdt = toUsdt(o.total, rate);
      await sb.from('orders').update({ crypto_amount: usdt, crypto_rate: rate }).eq('ref', o.ref);
    }
    return json({ ok: true, usdt, rate, address });
  } catch (e) {
    console.error(e);
    return json({ error: 'RATE_UNAVAILABLE' }, 502);
  }
});
