// Sends an M-Pesa STK push (PIN prompt) to the customer's phone via Stack Hero.
// Docs: https://stackhero.co.ke/docs
// The money lands in the linked till, paybill or bank account. In the Stack Hero
// portal set the linked account's webhook URL to
//   https://<project>.supabase.co/functions/v1/pay-webhook
//
// Secrets (supabase secrets set ...): STACKHERO_ACCOUNT_ID, STACKHERO_SECRET_KEY
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { ref, phone, method } = await req.json();
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Amount and customer always come from the stored order, never from the browser.
    const { data: o } = await sb.from('orders')
      .select('ref,first_name,last_name,phone,email,total,status').eq('ref', ref).maybeSingle();
    if (!o || o.phone !== String(phone).replace(/\s/g, '')) return json({ error: 'ORDER_NOT_FOUND' }, 404);
    if (o.status !== 'pending') return json({ error: 'ORDER_NOT_PENDING' }, 409);

    if (method !== 'mpesa') return json({ error: 'METHOD_NOT_SUPPORTED' }, 400);
    if (!o.phone.startsWith('+254')) return json({ error: 'MPESA_KENYA_ONLY' }, 400);
    if (!Number.isInteger(o.total) || o.total < 1 || o.total > 250000) return json({ error: 'INVALID_AMOUNT' }, 400);

    const r = await fetch('https://stackhero.co.ke/v1/stkpush', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_id: Deno.env.get('STACKHERO_ACCOUNT_ID'),
        secret_key: Deno.env.get('STACKHERO_SECRET_KEY'),
        phone: o.phone,
        amount: o.total,
        reference: o.ref,
        description: 'Talanta tickets',
      }),
    });
    const j = await r.json();
    if (!r.ok || !j.success) {
      console.error('stackhero', JSON.stringify(j));
      return json({ error: 'STK_FAILED' }, 502);
    }
    // Keep the transaction id so the webhook and support can trace the payment.
    const txId = String(j.data?.transaction_request_id ?? '');
    if (txId) await sb.from('orders').update({ pay_ref: txId }).eq('ref', o.ref);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: 'SERVER_ERROR' }, 500);
  }
});
