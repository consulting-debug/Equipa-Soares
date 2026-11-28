-- Já aplicada no projeto Supabase da Equipa Soares (28/11/2026). Guardada aqui como registo.
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  visitor_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  source text default 'site',
  utm jsonb default '{}'::jsonb
);
create table public.messages (
  id bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user','bot','system')),
  body text not null,
  created_at timestamptz not null default now()
);
create index messages_conv_idx on public.messages(conversation_id, id);
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid references public.conversations(id) on delete set null,
  created_at timestamptz not null default now(),
  name text, phone text, intent text, zone text, budget text, property_ref text, needs_to_sell text,
  consent boolean not null default false,
  ghl_contact_id text, ghl_status text default 'pendente', ghl_error text
);
create table public.imoveis_cache (
  ref text primary key,
  data jsonb not null,
  estado text,
  updated_at timestamptz not null default now()
);
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.leads enable row level security;
alter table public.imoveis_cache enable row level security;

-- 002: só as edge functions (service_role) acedem às tabelas.
grant usage on schema public to service_role;
grant select, insert, update, delete on public.conversations, public.messages, public.leads, public.imoveis_cache to service_role;
grant usage, select on all sequences in schema public to service_role;
revoke all on public.conversations, public.messages, public.leads, public.imoveis_cache from anon, authenticated;

-- 003 (28/11/2026): fotos dos imóveis no Storage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create table public.imovel_fotos (
  ref text not null, pos int not null, src text not null, path text, copied_at timestamptz, error text,
  primary key (ref, pos)
);
alter table public.imovel_fotos enable row level security;
grant select, insert, update, delete on public.imovel_fotos to service_role;
revoke all on public.imovel_fotos from anon, authenticated;

-- Fotos em alta resolução (l-view, 1200x800) guardadas em fotos/<ref>/hd/<pos>.jpg
alter table imovel_fotos add column if not exists hd boolean not null default false;
alter table imovel_fotos drop constraint if exists imovel_fotos_pkey;
alter table imovel_fotos add primary key (ref, pos, hd);
