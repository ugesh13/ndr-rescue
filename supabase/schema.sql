-- One row per failed delivery we are handling. `data` holds the whole conversation as JSON.
create table conversations (
  id uuid primary key,
  tenant text not null,          -- hash of the TMS API key, so each tenant sees only its own
  awb text not null,
  ndr_id text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant, ndr_id)        -- the database itself refuses a second conversation for one NDR
);
create index conversations_awb on conversations (tenant, awb);

-- Customers who said STOP. Only a hash of the phone number is kept here.
create table opt_outs (
  tenant text not null,
  phone_hash text not null,
  primary key (tenant, phone_hash)
);

-- A short lease so two copies of the server never handle one conversation at the same time.
create table locks (
  key text primary key,
  expires_at timestamptz not null
);

-- TMS requests made in the last minute, shared by every copy of the server.
create table tms_requests (
  tenant text not null,
  at timestamptz not null default now()
);
create index tms_requests_tenant_at on tms_requests (tenant, at);

-- Row level security with no policies: only the server's secret key can read or write.
alter table conversations enable row level security;
alter table opt_outs enable row level security;
alter table locks enable row level security;
alter table tms_requests enable row level security;

create function try_lock(p_key text, p_seconds int) returns boolean
language plpgsql set search_path = public as $$
declare got boolean;
begin
  insert into locks (key, expires_at) values (p_key, now() + make_interval(secs => p_seconds))
  on conflict (key) do update set expires_at = excluded.expires_at where locks.expires_at < now()
  returning true into got;
  return coalesce(got, false);
end $$;

-- Returns 0 if a request may be sent now, otherwise the milliseconds to wait.
create function take_tms_slot(p_tenant text, p_max int) returns int
language plpgsql set search_path = public as $$
declare used int; oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant));   -- one caller at a time per tenant
  delete from tms_requests where tenant = p_tenant and at < now() - interval '60 seconds';
  select count(*), min(at) into used, oldest from tms_requests where tenant = p_tenant;
  if used < p_max then
    insert into tms_requests (tenant) values (p_tenant);
    return 0;
  end if;
  return ceil(extract(epoch from (oldest + interval '60 seconds' - now())) * 1000)::int + 50;
end $$;

revoke execute on function try_lock(text, int), take_tms_slot(text, int) from public, anon, authenticated;
grant execute on function try_lock(text, int), take_tms_slot(text, int) to service_role;
