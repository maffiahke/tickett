-- Payments: M-Pesa STK push (Stack Hero) and USDT TRC20 (international buyers).
-- Run once in Supabase > SQL Editor, after schema.sql. Re-run schema.sql and seat-control.sql too.

alter table public.orders add column if not exists pay_ref text;   -- Stack Hero transaction id / M-Pesa receipt
alter table public.orders add column if not exists crypto_amount numeric(18,6);  -- USDT amount the buyer must send
alter table public.orders add column if not exists crypto_rate numeric(18,6);    -- KES per USD used for the quote
alter table public.orders add column if not exists crypto_tx_hash text;         -- TRON transaction hash the buyer submits after paying

-- Allow usdt orders (airtel/card stay allowed so older orders remain valid).
alter table public.orders drop constraint if exists orders_payment_method_check;
alter table public.orders add constraint orders_payment_method_check
  check (payment_method in ('mpesa','usdt','airtel','card','cash','complimentary'));

-- Lets the tickets page poll whether the customer has approved the phone prompt.
-- Needs both the order ref and the phone number used at checkout, so refs can't be probed.
create or replace function public.order_status(p_ref text, p_phone text) returns text
language sql stable security definer set search_path = '' as $$
  select status from public.orders
  where ref = p_ref and phone = regexp_replace(coalesce(p_phone, ''), '\s', '', 'g');
$$;
revoke all on function public.order_status(text,text) from public;
grant execute on function public.order_status(text,text) to anon, authenticated;

-- Saves the TRON transaction hash the buyer submits after paying in USDT.
-- Needs the order ref and the phone number used at checkout, so refs can't be probed.
create or replace function public.submit_tx_hash(p_ref text, p_phone text, p_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_order record;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[[:space:]]', '', 'g');
  v_hash text := lower(regexp_replace(btrim(coalesce(p_hash, '')), '^0x', ''));
begin
  if v_hash !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_HASH'; end if;
  select id, phone, status, payment_method into v_order
    from public.orders where ref = btrim(coalesce(p_ref, '')) for update;
  if v_order.id is null or v_order.phone <> v_phone then raise exception 'ORDER_NOT_FOUND'; end if;
  if v_order.payment_method <> 'usdt' then raise exception 'METHOD_NOT_SUPPORTED'; end if;
  if v_order.status <> 'pending' then raise exception 'ORDER_NOT_PENDING'; end if;
  if exists (select 1 from public.orders where crypto_tx_hash = v_hash and id <> v_order.id) then
    raise exception 'HASH_ALREADY_USED'; end if;
  update public.orders set crypto_tx_hash = v_hash where id = v_order.id;
end $$;
revoke all on function public.submit_tx_hash(text,text,text) from public;
grant execute on function public.submit_tx_hash(text,text,text) to anon, authenticated;
