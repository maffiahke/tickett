-- Payments: M-Pesa STK push (Stack Hero) and USDT TRC20 (international buyers).
-- Run once in Supabase > SQL Editor, after schema.sql. Re-run schema.sql and seat-control.sql too.

alter table public.orders add column if not exists pay_ref text;   -- Stack Hero transaction id / M-Pesa receipt
alter table public.orders add column if not exists crypto_amount numeric(18,6);  -- USDT amount the buyer must send
alter table public.orders add column if not exists crypto_rate numeric(18,6);    -- KES per USD used for the quote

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
