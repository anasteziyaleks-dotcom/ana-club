begin;

create schema ana_private;
revoke all on schema ana_private from public, anon, authenticated;
alter default privileges in schema ana_private revoke execute on functions from public;

create table ana_private.season (
  id text primary key,
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  capsule_accepting boolean not null default false,
  capsule_opens_at timestamptz not null,
  check (capsule_opens_at >= '2027-12-01 00:00+05' and capsule_opens_at < '2028-01-01 00:00+05')
);
insert into ana_private.season values
  ('december-2026', '2026-12-01 00:00+05', '2027-01-01 00:00+05', false, '2027-12-01 00:00+05');

-- One owner, provisioned in the SQL editor using the verified numeric Twitch ID.
create table ana_private.channel (
  singleton boolean primary key default true check (singleton),
  twitch_id text unique not null check (twitch_id ~ '^[0-9]{1,30}$')
);
create table ana_private.viewer (
  twitch_id text primary key check (twitch_id ~ '^[0-9]{1,30}$'),
  auth_id uuid unique not null references auth.users(id) on delete cascade,
  nickname text not null check (length(nickname) between 1 and 100),
  avatar text,
  registered_at timestamptz not null default now()
);
create table ana_private.event (
  season_id text not null references ana_private.season,
  event_id text not null default gen_random_uuid()::text,
  title text not null check (length(btrim(title)) between 1 and 100),
  summary text not null check (length(btrim(summary)) between 1 and 160),
  details text not null check (length(btrim(details)) between 1 and 4000),
  icon text not null,
  sort_order integer not null check (sort_order > 0),
  status text not null default 'planned' check (status in ('planned', 'live', 'done')),
  unlocked boolean not null default true,
  primary key (season_id, event_id),
  unique (season_id, sort_order) deferrable initially deferred,
  check ((event_id = 'december-finale') = (sort_order = 2147483647)),
  check (unlocked or (event_id = 'december-finale' and status = 'planned'))
);
create table ana_private.visit (
  season_id text not null references ana_private.season,
  twitch_id text not null references ana_private.viewer on delete cascade,
  stream_id text not null check (length(btrim(stream_id)) between 1 and 100),
  recorded_at timestamptz not null default now(),
  source text not null check (source in ('manual', 'chat')),
  primary key (season_id, twitch_id, stream_id)
);
create table ana_private.achievement (
  season_id text not null references ana_private.season,
  twitch_id text not null references ana_private.viewer on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 100),
  granted_at timestamptz not null default now(),
  primary key (season_id, twitch_id, title)
);
create table ana_private.capsule (
  season_id text not null references ana_private.season,
  twitch_id text not null references ana_private.viewer on delete cascade,
  message text not null check (length(btrim(message)) between 1 and 1000),
  saved_at timestamptz not null default now(),
  primary key (season_id, twitch_id)
);

do $$
declare name text;
begin
  foreach name in array array['season', 'channel', 'viewer', 'event', 'visit', 'achievement', 'capsule'] loop
    execute format('alter table ana_private.%I enable row level security', name);
    execute format('create policy rpc_only on ana_private.%I as restrictive for all to anon, authenticated using (false) with check (false)', name);
  end loop;
end $$;

create function ana_private.twitch_id() returns text
language sql stable security definer set search_path = ''
as $$
  select provider_id from auth.identities
  where user_id = auth.uid() and provider = 'twitch' and provider_id ~ '^[0-9]{1,30}$'
  order by created_at limit 1
$$;

create function ana_private.require_admin() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from ana_private.channel where twitch_id = ana_private.twitch_id()) then
    raise exception 'Доступ только владельцу канала.' using errcode = '42501';
  end if;
end $$;

-- Serialize administrative writes and allocations for this season.
create function ana_private.lock_season() returns void
language sql set search_path = ''
as $$ select pg_advisory_xact_lock(7296612026) $$;

create function public.ana_is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists(select 1 from ana_private.channel where twitch_id = ana_private.twitch_id())
$$;

create function public.ana_register() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_id text;
  v_data jsonb;
  v_name text;
  v_avatar text;
  v_viewer ana_private.viewer;
begin
  v_id := ana_private.twitch_id();
  if v_id is null then
    raise exception 'Войдите через Twitch.' using errcode = '42501';
  end if;
  select identity_data into v_data from auth.identities
    where user_id = auth.uid() and provider = 'twitch' and provider_id = v_id;
  v_name := left(coalesce(nullif(v_data->>'preferred_username',''), nullif(v_data->>'user_name',''),
    nullif(v_data->>'name',''), 'Зритель Twitch'), 100);
  v_avatar := coalesce(v_data->>'avatar_url', v_data->>'picture');
  insert into ana_private.viewer (twitch_id, auth_id, nickname, avatar)
    values (v_id, auth.uid(), v_name, case when v_avatar ~ '^https://' and length(v_avatar) <= 2048 then v_avatar end)
    on conflict (twitch_id) do update set nickname = excluded.nickname, avatar = excluded.avatar
    where ana_private.viewer.auth_id = auth.uid()
    returning * into v_viewer;
  if not found then
    raise exception 'Идентификатор Twitch уже связан с другим аккаунтом.' using errcode = '42501';
  end if;
  return jsonb_build_object('twitch_id', v_viewer.twitch_id, 'name', v_viewer.nickname,
    'avatar', v_viewer.avatar, 'admin', public.ana_is_admin());
end $$;

create function public.ana_events() returns table (
  event_id text, title text, summary text, details text, icon text,
  sort_order integer, status text, unlocked boolean
)
language sql stable security definer set search_path = ''
as $$
  select e.event_id, e.title, e.summary, e.details, e.icon, e.sort_order, e.status, e.unlocked
  from ana_private.event e where e.season_id = 'december-2026' order by e.sort_order
$$;

create function public.ana_admin_event(p_action text, p_id text, p_title text, p_summary text,
  p_details text, p_status text, p_unlocked boolean) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  current_event ana_private.event;
  neighbor ana_private.event;
  next_position integer;
begin
  perform ana_private.require_admin();
  perform ana_private.lock_season();
  if p_action = 'create' then
    select coalesce(max(sort_order), 0) + 1 into next_position from ana_private.event
      where season_id = 'december-2026' and event_id <> 'december-finale';
    insert into ana_private.event(season_id, title, summary, details, icon, sort_order, status)
      values ('december-2026', btrim(p_title), btrim(p_summary), btrim(p_details), 'sparkle', next_position, p_status);
    return;
  end if;
  select * into current_event from ana_private.event where season_id = 'december-2026' and event_id = p_id;
  if not found then raise exception 'Ивент не найден.'; end if;
  if p_action = 'update' then
    update ana_private.event set title = btrim(p_title), summary = btrim(p_summary), details = btrim(p_details),
      status = case when p_id = 'december-finale' and not p_unlocked then 'planned' else p_status end,
      unlocked = p_id <> 'december-finale' or p_unlocked
      where season_id = 'december-2026' and event_id = p_id;
    return;
  end if;
  if p_id = 'december-finale' then raise exception 'Финал всегда остаётся последним.'; end if;
  if p_action = 'delete' then
    delete from ana_private.event where season_id = 'december-2026' and event_id = p_id;
  elsif p_action in ('up', 'down') then
    select * into neighbor from ana_private.event
      where season_id = 'december-2026' and event_id <> 'december-finale'
      and ((p_action = 'up' and sort_order < current_event.sort_order) or (p_action = 'down' and sort_order > current_event.sort_order))
      order by case when p_action = 'up' then -sort_order else sort_order end limit 1;
    if found then
      update ana_private.event set sort_order = case when event_id = p_id then neighbor.sort_order else current_event.sort_order end
        where season_id = 'december-2026' and event_id in (p_id, neighbor.event_id);
    end if;
  else
    raise exception 'Неизвестное действие.';
  end if;
end $$;

create function public.ana_admin_viewer_credit(p_twitch_id text, p_kind text, p_value text) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  if p_kind = 'visit' then
    insert into ana_private.visit (season_id, twitch_id, stream_id, source)
      values ('december-2026', p_twitch_id, btrim(p_value), 'manual') on conflict do nothing;
  elsif p_kind = 'achievement' then
    insert into ana_private.achievement (season_id, twitch_id, title)
      values ('december-2026', p_twitch_id, btrim(p_value)) on conflict do nothing;
  else raise exception 'Неизвестное начисление.';
  end if;
end $$;

create function public.ana_capsule() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('accepting', s.capsule_accepting and now() < s.capsule_opens_at,
    'opens_at', s.capsule_opens_at, 'saved', c.saved_at is not null,
    'message', case when now() >= s.capsule_opens_at then c.message end)
  from ana_private.season s left join ana_private.capsule c
    on c.season_id = s.id and c.twitch_id = ana_private.twitch_id()
  where s.id = 'december-2026'
$$;

create function public.ana_save_capsule(p_message text) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_id text := ana_private.twitch_id();
  settings ana_private.season;
begin
  if v_id is null then raise exception 'Войдите через Twitch.' using errcode = '42501'; end if;
  select * into settings from ana_private.season where id = 'december-2026' for update;
  if not settings.capsule_accepting or clock_timestamp() >= settings.capsule_opens_at then
    raise exception 'Приём посланий закрыт.';
  end if;
  insert into ana_private.capsule (season_id, twitch_id, message)
    values ('december-2026', v_id, btrim(p_message))
    on conflict (season_id, twitch_id) do update set message = excluded.message, saved_at = now();
  return public.ana_capsule();
end $$;

create function public.ana_admin_capsule(p_accepting boolean default null, p_opens_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare settings ana_private.season;
begin
  perform ana_private.require_admin();
  select * into settings from ana_private.season where id = 'december-2026' for update;
  if p_accepting is not null or p_opens_at is not null then
    if clock_timestamp() >= settings.capsule_opens_at then raise exception 'Капсула уже открылась.'; end if;
    update ana_private.season set capsule_accepting = coalesce(p_accepting, capsule_accepting),
      capsule_opens_at = coalesce(p_opens_at, capsule_opens_at)
      where id = 'december-2026' returning * into settings;
  end if;
  return jsonb_build_object('accepting', settings.capsule_accepting, 'opens_at', settings.capsule_opens_at,
    'count', (select count(*) from ana_private.capsule where season_id = settings.id));
end $$;

revoke execute on function public.ana_is_admin(), public.ana_register(), public.ana_events(),
  public.ana_admin_event(text,text,text,text,text,text,boolean), public.ana_admin_viewer_credit(text,text,text),
  public.ana_capsule(), public.ana_save_capsule(text), public.ana_admin_capsule(boolean,timestamptz)
  from public, anon, authenticated;
grant execute on function public.ana_events() to anon, authenticated;
grant execute on function public.ana_is_admin(), public.ana_register(),
  public.ana_admin_event(text,text,text,text,text,text,boolean), public.ana_admin_viewer_credit(text,text,text),
  public.ana_capsule(), public.ana_save_capsule(text), public.ana_admin_capsule(boolean,timestamptz)
  to authenticated;

insert into ana_private.event (season_id, event_id, title, summary, details, icon, sort_order, unlocked) values
  ('december-2026', 'christmas-tree', 'Christmas Tree', 'Украшаем ёлку вместе.', 'На стриме собираем ёлку сообщества. За донат или подписку можно выбрать именное украшение, которое появится на общей ёлке.', 'tree-evergreen', 1, true),
  ('december-2026', 'mystery-bag', 'Mystery Bag', 'Что спрятано в мешке?', 'Аня даёт подсказки о спрятанных предметах. Предлагайте версии в чате, пока кто-нибудь не назовёт предмет.', 'bag', 2, true),
  ('december-2026', 'wordtron', 'Словотрон', 'Чемпионат по угадыванию слов.', 'Угадываем слова по подсказкам в чате Twitch. Во время стрима Аня объявит правила раундов и подведёт итоги чемпионата.', 'text-aa', 3, true),
  ('december-2026', 'horror-night', 'Christmas Horror Night', 'Новогодний хоррор на стриме.', 'Выключаем свет и вместе проходим новогодний хоррор. Реагируем на сюжет и обсуждаем самые страшные моменты в чате.', 'ghost', 4, true),
  ('december-2026', 'guess-game', 'Guess the Game', 'Угадываем видеоигры по деталям.', 'Узнайте видеоигру по фрагменту экрана, звуку или подсказке. Ответы принимаются в чате во время раунда.', 'game-controller', 5, true),
  ('december-2026', 'game-auction', 'Game Auction', 'Выбираем игру для стрима.', 'На игроаукционе сообщество предложит игры, а Аня объяснит порядок выбора на стриме.', 'gavel', 6, true),
  ('december-2026', 'movie-night', 'Christmas Movie Night', 'Смотрим фильм синхронно.', 'Запускаем фильм одновременно по сигналу Ани и обсуждаем любимые сцены в чате.', 'film-slate', 7, true),
  ('december-2026', 'community-night', 'Community Game Night', 'Вечер игр со зрителями.', 'Играем со зрителями канала. Аня объяснит, как присоединиться к лобби и когда начинается следующий раунд.', 'users-three', 8, true),
  ('december-2026', 'chat-vs-ana', 'Chat vs Ana', 'Аня против чата.', 'Чат и Аня соревнуются в серии испытаний. Формат и правила подсчёта результатов будут объявлены перед началом.', 'sword', 9, true),
  ('december-2026', 'time-capsule', 'Time Capsule', 'Письмо себе в декабрь 2027.', 'Оставьте письмо себе или сообществу. Капсулу откроют в декабре 2027 года.', 'hourglass', 10, true),
  ('december-2026', 'pizza-party', 'Pizza Party', 'Готовим пиццу по указаниям чата.', 'Чат предлагает ингредиенты и решает, что добавить, а Аня готовит пиццу в прямом эфире.', 'pizza', 11, true),
  ('december-2026', 'december-finale', 'December Finale', 'Закрываем сезон вместе.', 'Вспомним любимые моменты, подведём итоги и попрощаемся с декабрьским сезоном.', 'sparkle', 2147483647, false);

-- Import real statuses if the optional v1 table was installed.
do $$
begin
  if to_regclass('public.season_events') is not null then
    execute $import$
      update ana_private.event e set
        status = case when e.event_id = 'december-finale' and not old.unlocked then 'planned' else old.status end,
        unlocked = e.event_id <> 'december-finale' or old.unlocked
      from public.season_events old where old.season_id = e.season_id and old.event_id = e.event_id
    $import$;
  end if;
end $$;

commit;
