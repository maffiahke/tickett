// Stack Hero calls this when an M-Pesa prompt finishes (paid, failed, cancelled or timed out).
// Docs: https://stackhero.co.ke/docs
// In the Stack Hero portal set the linked account's webhook URL to
//   https://<project>.supabase.co/functions/v1/pay-webhook
// and put the account's webhook secret in the STACKHERO_WEBHOOK_SECRET secret.
// Deploy with:  supabase functions deploy pay-webhook --no-verify-jwt
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// X-StackHero-Signature = "sha256=" + HMAC-SHA256(timestamp + "." + raw_body, webhook_secret)
async function validSignature(rawBody: string, ts: string, sig: string, secret: string) {
  if (!ts || !sig || !secret) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key,
    new TextEncoder().encode(`${ts}.${rawBody}`)));
  const expected = 'sha256=' + [...mac].map((b) => b.toString(16).padStart(2, '0')).join('');
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const raw = await req.text();
  const ts = req.headers.get('x-stackhero-timestamp') ?? '';
  const sig = req.headers.get('x-stackhero-signature') ?? '';
  if (!(await validSignature(raw, ts, sig, Deno.env.get('STACKHERO_WEBHOOK_SECRET') ?? ''))) {
    return new Response('forbidden', { status: 401 });
  }
  // Reject old deliveries so a captured webhook cannot be replayed.
  if (!/^\d+$/.test(ts) || Math.abs(Math.floor(Date.now() / 1000) - Number(ts)) > 300) {
    return new Response('stale', { status: 401 });
  }
  try {
    const evt = JSON.parse(raw);
    const d = evt?.data ?? {};
    if (evt?.event !== 'stkpush.success' || d.status !== 'success') return new Response('ignored');
    const ref = String(d.reference ?? '');
    const txId = String(d.transaction_request_id ?? '');
    if (!ref || !txId) return new Response('ignored');

    // Never trust the webhook body alone: ask Stack Hero for the real transaction.
    const v = await fetch('https://stackhero.co.ke/v1/tstatus', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        account_id: Deno.env.get('STACKHERO_ACCOUNT_ID'),
        secret_key: Deno.env.get('STACKHERO_SECRET_KEY'),
        transaction_request_id: txId,
      }),
    });
    const t = (await v.json())?.data;
    if (!t || t.status !== 'success' || String(t.reference ?? '') !== ref) {
      return new Response('not successful');
    }

    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: o } = await sb.from('orders').select('id,total,status').eq('ref', ref).maybeSingle();
    if (!o) return new Response('unknown order');
    if (Number(t.amount) < o.total) {
      console.error('amount mismatch', ref, t.amount, o.total);
      return new Response('amount mismatch');
    }
    if (o.status === 'pending') {
      await sb.from('orders').update({ status: 'paid', pay_ref: String(t.mpesa_receipt ?? txId) }).eq('id', o.id);
    }
    return new Response('ok');
  } catch (e) {
    console.error(e);
    return new Response('error', { status: 500 });
  }
});
