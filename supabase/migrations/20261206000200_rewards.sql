begin;

create table ana_private.reward (
  id uuid primary key default gen_random_uuid(),
  season_id text not null references ana_private.season,
  title text not null check (length(btrim(title)) between 1 and 100),
  description text not null check (length(btrim(description)) between 1 and 1000),
  rarity text not null check (rarity in ('common','rare','epic','legendary')),
  weight integer not null check (weight between 1 and 100000),
  max_issues integer check (max_issues >= 0),
  enabled boolean not null default true,
  unique (season_id,id)
);
create table ana_private.reward_issue (
  code text primary key default upper(replace(gen_random_uuid()::text, '-', '')),
  season_id text not null references ana_private.season,
  reward_id uuid not null,
  -- Preserve issuance and stock history even if the Supabase account is removed.
  twitch_id text not null check (twitch_id ~ '^[0-9]{1,30}$'),
  source text not null check (source in ('promo','manual','drop')),
  status text not null check (status in ('available','activated','fulfilled','void')),
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  activated_at timestamptz,
  fulfilled_at timestamptz,
  voided_at timestamptz,
  foreign key (season_id,reward_id) references ana_private.reward(season_id,id),
  unique (season_id,twitch_id,code),
  check (source = 'drop' or opened_at is null),
  check (status not in ('activated','fulfilled') or activated_at is not null),
  check (status <> 'fulfilled' or fulfilled_at is not null),
  check (status <> 'void' or voided_at is not null)
);
create index reward_issue_stock on ana_private.reward_issue (season_id,reward_id) where status <> 'void';
create index reward_issue_viewer on ana_private.reward_issue (season_id,twitch_id,created_at desc);
alter table ana_private.reward enable row level security;
alter table ana_private.reward_issue enable row level security;
create policy rpc_only on ana_private.reward as restrictive
  for all to anon, authenticated using (false) with check (false);
create policy rpc_only on ana_private.reward_issue as restrictive
  for all to anon, authenticated using (false) with check (false);

insert into ana_private.reward (season_id,title,description,rarity,weight) values
  ('december-2026','Заказ трека','Выберите трек для стрима.','common',30),
  ('december-2026','Выбор задания','Выберите задание для Ани.','common',25),
  ('december-2026','Именное украшение на ёлку','Выберите именное украшение для ёлки сообщества.','rare',16),
  ('december-2026','Бесплатное вращение рулетки','Запустите одно вращение Challenge Roulette.','rare',14),
  ('december-2026','Караоке','Выберите песню для караоке.','epic',8),
  ('december-2026','Выбор игры для стрима','Выберите игру для одного из стримов.','epic',6),
  ('december-2026','Секретная награда','Аня раскроет детали победителю.','legendary',1);

create function ana_private.reward_used(p_reward uuid) returns bigint
language sql stable set search_path = ''
as $$ select count(*) from ana_private.reward_issue where season_id = 'december-2026' and reward_id = p_reward and status <> 'void' $$;

-- Only reachable from admin/worker RPCs. All callers take the same season lock.
create function ana_private.issue_reward(p_twitch_id text,p_reward uuid,p_source text) returns text
language plpgsql set search_path = ''
as $$
declare
  v_reward ana_private.reward;
  v_code text;
begin
  if not exists (select 1 from ana_private.viewer where twitch_id = p_twitch_id) then
    raise exception 'Зритель не найден.';
  end if;
  select * into v_reward from ana_private.reward where id = p_reward and season_id = 'december-2026';
  if not found or not v_reward.enabled
      or (v_reward.max_issues is not null and ana_private.reward_used(p_reward) >= v_reward.max_issues) then
    raise exception 'Награда недоступна или лимит исчерпан.';
  end if;

  insert into ana_private.reward_issue (season_id,reward_id,twitch_id,source,status,activated_at)
    values ('december-2026',p_reward,p_twitch_id,p_source,
      case when p_source = 'manual' then 'activated' else 'available' end,
      case when p_source = 'manual' then clock_timestamp() end)
    returning code into v_code;
  return v_code;
end $$;

create function public.ana_admin_rewards() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(r) || jsonb_build_object('used',ana_private.reward_used(r.id)) order by r.title)
    from ana_private.reward r where r.season_id = 'december-2026'), '[]'::jsonb);
end $$;

create function public.ana_admin_reward_save(p_id uuid, p_title text, p_description text,
  p_rarity text, p_weight integer, p_max integer, p_enabled boolean)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform ana_private.require_admin();
  perform ana_private.lock_season();
  if p_id is null then
    insert into ana_private.reward(season_id,title,description,rarity,weight,max_issues,enabled)
      values('december-2026',btrim(p_title),btrim(p_description),p_rarity,p_weight,p_max,p_enabled)
      returning id into v_id;
  else
    if p_max is not null and p_max < ana_private.reward_used(p_id) then
      raise exception 'Лимит ниже уже зарезервированного количества.';
    end if;
    update ana_private.reward set title = btrim(p_title), description = btrim(p_description), rarity = p_rarity,
      weight = p_weight, max_issues = p_max, enabled = p_enabled where id = p_id and season_id = 'december-2026'
      returning id into v_id;
    if not found then raise exception 'Награда не найдена.'; end if;
  end if;
  return v_id;
end $$;

create function public.ana_admin_issue(p_twitch_id text,p_reward uuid,p_manual boolean) returns text
language plpgsql security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  perform ana_private.lock_season();
  return ana_private.issue_reward(p_twitch_id,p_reward,case when p_manual then 'manual' else 'promo' end);
end $$;

create function public.ana_admin_codes(p_query text default '', p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc, page.code)
    from (
      select i.code,i.twitch_id,v.nickname,i.status,i.source,i.created_at,r.title
      from ana_private.reward_issue i join ana_private.reward r on r.id = i.reward_id
        left join ana_private.viewer v on v.twitch_id = i.twitch_id
      where i.season_id = 'december-2026' and (
        strpos(i.code,upper(btrim(p_query))) > 0 or strpos(i.twitch_id,btrim(p_query)) > 0
        or strpos(lower(v.nickname),lower(btrim(p_query))) > 0)
      order by i.created_at desc, i.code limit 25 offset greatest(p_offset,0)
    ) page), '[]'::jsonb);
end $$;

create function public.ana_admin_code_status(p_code text,p_status text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  perform ana_private.lock_season();
  update ana_private.reward_issue set status = p_status,
    fulfilled_at = case when p_status = 'fulfilled' then clock_timestamp() else fulfilled_at end,
    voided_at = case when p_status = 'void' then clock_timestamp() else voided_at end
    where season_id = 'december-2026' and code = upper(btrim(p_code)) and (
      (p_status = 'fulfilled' and status = 'activated') or
      (p_status = 'void' and status in ('available','activated')));
  if not found then raise exception 'Код не найден или переход недоступен.'; end if;
end $$;

create function public.ana_redeem(p_code text) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_title text;
begin
  update ana_private.reward_issue i set status = 'activated', activated_at = clock_timestamp()
    from ana_private.reward r
    where i.reward_id = r.id and i.season_id = 'december-2026' and i.twitch_id = ana_private.twitch_id()
      and i.code = upper(btrim(p_code)) and i.status = 'available' and (i.source <> 'drop' or i.opened_at is not null)
    returning r.title into v_title;
  if not found then raise exception 'Код недоступен или уже активирован.'; end if;
  return v_title;
end $$;

create function public.ana_open_gift() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update ana_private.reward_issue set opened_at = coalesce(opened_at,clock_timestamp())
    where season_id = 'december-2026' and twitch_id = ana_private.twitch_id() and source = 'drop' and status <> 'void';
  if not found then raise exception 'У вас нет доступного подарка.'; end if;
end $$;

create function public.ana_account() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'visits', (select count(*) from ana_private.visit where season_id = 'december-2026' and twitch_id = v.twitch_id),
    'achievements', coalesce((select jsonb_agg(title order by granted_at desc)
      from ana_private.achievement where season_id = 'december-2026' and twitch_id = v.twitch_id), '[]'::jsonb),
    'gift', (select case when opened_at is null then jsonb_build_object('opened',false)
      else jsonb_build_object('opened',true,'title',r.title,'status',i.status) end
      from ana_private.reward_issue i join ana_private.reward r on r.id = i.reward_id
      where i.season_id = 'december-2026' and i.twitch_id = v.twitch_id and i.source = 'drop' and i.status <> 'void'),
    'codes', coalesce((select jsonb_agg(jsonb_build_object(
      'code', i.code, 'status', i.status, 'title', r.title, 'source', i.source, 'created_at', i.created_at) order by i.created_at desc)
      from ana_private.reward_issue i join ana_private.reward r on r.id = i.reward_id
      where i.season_id = 'december-2026' and i.twitch_id = v.twitch_id and (i.source <> 'drop' or i.opened_at is not null)), '[]'::jsonb),
    'capsule', public.ana_capsule())
  from ana_private.viewer v where v.twitch_id = ana_private.twitch_id() and v.auth_id = auth.uid()
$$;

revoke execute on function public.ana_admin_rewards(), public.ana_admin_reward_save(uuid,text,text,text,integer,integer,boolean),
  public.ana_admin_issue(text,uuid,boolean), public.ana_admin_codes(text,integer), public.ana_admin_code_status(text,text),
  public.ana_redeem(text), public.ana_open_gift(), public.ana_account() from public, anon, authenticated;
grant execute on function public.ana_admin_rewards(), public.ana_admin_reward_save(uuid,text,text,text,integer,integer,boolean),
  public.ana_admin_issue(text,uuid,boolean), public.ana_admin_codes(text,integer), public.ana_admin_code_status(text,text),
  public.ana_redeem(text), public.ana_open_gift(), public.ana_account() to authenticated;

commit;
