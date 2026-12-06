begin;

create table ana_private.drop_settings (
  season_id text primary key references ana_private.season,
  min_visits integer not null default 3 check (min_visits between 1 and 1000),
  min_messages integer not null default 5 check (min_messages between 1 and 1000),
  recent_minutes integer not null default 15 check (recent_minutes between 1 and 120),
  max_per_stream integer not null default 1 check (max_per_stream between 1 and 20),
  auto_enabled boolean not null default false,
  auto_from integer not null default 20 check (auto_from between 1 and 720),
  auto_to integer not null default 90 check (auto_to between auto_from and 720),
  bot_ids text[] not null default '{}',
  check (cardinality(bot_ids) <= 200)
);
insert into ana_private.drop_settings (season_id) values ('december-2026');

create table ana_private.stream (
  season_id text not null references ana_private.season,
  twitch_stream_id text not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  next_drop_at timestamptz not null,
  primary key (season_id,twitch_stream_id),
  check (ended_at is null or ended_at >= started_at)
);
create unique index one_live_stream on ana_private.stream(season_id) where ended_at is null;

create table ana_private.twitch_cursor (
  season_id text primary key references ana_private.season,
  state_at timestamptz not null
);
create table ana_private.twitch_receipt (
  id text primary key,
  received_at timestamptz not null default now()
);
create index twitch_receipt_age on ana_private.twitch_receipt(received_at);
create table ana_private.chat_activity (
  season_id text not null,
  stream_id text not null,
  twitch_id text not null references ana_private.viewer on delete cascade,
  counted integer not null check (counted > 0),
  last_at timestamptz not null,
  primary key (season_id,stream_id,twitch_id),
  foreign key (season_id,stream_id) references ana_private.stream(season_id,twitch_stream_id)
);
create index chat_viewer on ana_private.chat_activity(season_id,twitch_id);
create table ana_private.chat_fingerprint (
  message_id text primary key,
  season_id text not null,
  stream_id text not null,
  twitch_id text not null,
  digest bytea not null,
  unique(season_id,stream_id,twitch_id,digest),
  foreign key (season_id,twitch_id,stream_id)
    references ana_private.visit(season_id,twitch_id,stream_id) on delete cascade
);
create table ana_private.drop_win (
  season_id text not null,
  twitch_id text not null,
  stream_id text not null,
  code text not null unique,
  won_at timestamptz not null default now(),
  primary key (season_id,twitch_id),
  foreign key (season_id,stream_id) references ana_private.stream(season_id,twitch_stream_id),
  foreign key (season_id,twitch_id,code) references ana_private.reward_issue(season_id,twitch_id,code)
);
create index drop_stream on ana_private.drop_win(season_id,stream_id);

do $$
declare name text;
begin
  foreach name in array array['drop_settings','stream','twitch_cursor','twitch_receipt','chat_activity','chat_fingerprint','drop_win'] loop
    execute format('alter table ana_private.%I enable row level security',name);
    execute format('create policy rpc_only on ana_private.%I as restrictive for all to anon, authenticated using (false) with check (false)',name);
  end loop;
end $$;

-- Uniform sample from the random first 32 bits of a RFC 4122 v4 UUID.
create function ana_private.random_unit() returns double precision
language sql volatile set search_path = ''
as $$ select (('x' || left(gen_random_uuid()::text,8))::bit(32)::bigint + 0.5) / 4294967296.0 $$;

create function ana_private.next_drop(p_anchor timestamptz,p_from integer,p_to integer) returns timestamptz
language sql volatile set search_path = ''
as $$ select p_anchor + make_interval(secs => p_from*60 + (p_to - p_from)*60*ana_private.random_unit()) $$;

-- Edge Function only. All state changes and receipt deduplication share one transaction.
create function public.ana_ingest_twitch(p_id text,p_type text,p_sent_at timestamptz,p_event jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  settings ana_private.drop_settings;
  live ana_private.stream;
  season ana_private.season;
  v_channel text;
  v_viewer text;
  v_stream text;
  v_started timestamptz;
  v_normalized text;
  v_message_id text;
begin
  select twitch_id into v_channel from ana_private.channel;
  if v_channel is null or p_event->>'broadcaster_user_id' is distinct from v_channel then
    raise exception 'Unexpected Twitch broadcaster.' using errcode = '42501';
  end if;
  if p_sent_at is null or abs(extract(epoch from clock_timestamp()-p_sent_at)) > 600
    or p_id is null or length(p_id) not between 1 and 200 then raise exception 'Invalid EventSub envelope.'; end if;

  perform ana_private.lock_season();
  insert into ana_private.twitch_receipt(id) values (p_id) on conflict do nothing;
  if not found then return 'duplicate'; end if;

  select * into season from ana_private.season where id = 'december-2026';
  if p_sent_at < season.starts_at or p_sent_at >= season.ends_at then return 'outside-season'; end if;
  select * into settings from ana_private.drop_settings where season_id = season.id;
  select * into live from ana_private.stream where season_id = season.id and ended_at is null;

  if p_type in ('stream.online','stream.offline') then
    -- An older notification must never reopen or close the latest stream.
    insert into ana_private.twitch_cursor(season_id,state_at) values (season.id,p_sent_at)
      on conflict (season_id) do update set state_at = excluded.state_at
      where excluded.state_at > ana_private.twitch_cursor.state_at;
    if not found then return 'old-transition'; end if;
    if p_type = 'stream.online' then
      v_stream := p_event->>'id';
      v_started := (p_event->>'started_at')::timestamptz;
      if v_stream is null or length(v_stream) not between 1 and 100 or v_started is null
        or v_started < season.starts_at or v_started > p_sent_at then return 'invalid-stream'; end if;
      if exists(select 1 from ana_private.stream where season_id = season.id and twitch_stream_id = v_stream) then
        return 'known-stream';
      end if;
      update ana_private.stream set ended_at = greatest(started_at,v_started)
        where season_id = season.id and ended_at is null;
      insert into ana_private.stream(season_id,twitch_stream_id,started_at,next_drop_at)
        values (season.id,v_stream,v_started,ana_private.next_drop(v_started,settings.auto_from,settings.auto_to));
      return 'online';
    end if;
    update ana_private.stream set ended_at = p_sent_at
      where season_id = season.id and ended_at is null and started_at <= p_sent_at;
    return 'offline';
  end if;

  if p_type <> 'channel.chat.message' or live.twitch_stream_id is null or p_sent_at < live.started_at
    or p_sent_at > live.started_at + interval '24 hours' then return 'no-active-stream'; end if;
  v_viewer := p_event->>'chatter_user_id';
  v_message_id := p_event->>'message_id';
  v_normalized := lower(regexp_replace(btrim(p_event#>>'{message,text}'),'[[:space:]]+',' ','g'));

  if v_viewer = v_channel or v_viewer = any(settings.bot_ids)
    or coalesce(p_event->>'source_broadcaster_user_id',v_channel) <> v_channel
    or exists (select 1 from jsonb_array_elements(coalesce(p_event->'badges','[]'::jsonb)) b where b->>'set_id' in ('bot','bot-badge'))
    or not exists (select 1 from ana_private.viewer where twitch_id = v_viewer)
    or v_message_id is null or length(v_message_id) not between 1 and 200
    or v_normalized is null or length(v_normalized) not between 2 and 500
    or v_normalized ~ '^[[:space:]]*[!/]'
    or not (v_normalized ~ '[[:alnum:]]') then return 'filtered'; end if;
  v_normalized := btrim(regexp_replace(v_normalized,'[[:punct:][:space:]]+',' ','g'));
  if exists (select 1 from ana_private.chat_activity
      where season_id = season.id and stream_id = live.twitch_stream_id and twitch_id = v_viewer
        and p_sent_at < last_at + interval '8 seconds') then return 'rate-limited'; end if;

  if exists (select 1 from ana_private.chat_fingerprint where message_id = v_message_id) then return 'duplicate-message'; end if;
  insert into ana_private.visit(season_id,twitch_id,stream_id,recorded_at,source)
    values (season.id,v_viewer,live.twitch_stream_id,p_sent_at,'chat') on conflict do nothing;
  insert into ana_private.chat_fingerprint(message_id,season_id,stream_id,twitch_id,digest)
    values(v_message_id,season.id,live.twitch_stream_id,v_viewer,sha256(convert_to(v_normalized,'UTF8')))
    on conflict do nothing;
  if not found then return 'duplicate-message'; end if;
  insert into ana_private.chat_activity(season_id,stream_id,twitch_id,counted,last_at)
    values (season.id,live.twitch_stream_id,v_viewer,1,p_sent_at)
    on conflict(season_id,stream_id,twitch_id) do update
      set counted = ana_private.chat_activity.counted + 1,last_at = excluded.last_at;
  return 'counted';
end $$;

create function ana_private.eligible(p_stream text) returns table (twitch_id text, visits bigint)
language sql stable set search_path = ''
as $$
  select a.twitch_id, v.visits
  from ana_private.chat_activity a join ana_private.drop_settings s on s.season_id = a.season_id
  join ana_private.channel ch on true
  cross join lateral (select count(*) as visits from ana_private.visit
    where season_id = a.season_id and twitch_id = a.twitch_id) v
  where a.season_id = 'december-2026' and a.stream_id = p_stream
    and a.twitch_id <> ch.twitch_id and not (a.twitch_id = any(s.bot_ids))
    and v.visits >= s.min_visits and a.counted >= s.min_messages
    and a.last_at >= now() - make_interval(mins => s.recent_minutes)
    and not exists(select 1 from ana_private.drop_win w where w.season_id = a.season_id and w.twitch_id = a.twitch_id)
$$;

create function ana_private.draw(p_auto boolean) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  s ana_private.drop_settings;
  live ana_private.stream;
  v_winner text;
  v_reward ana_private.reward;
  v_code text;
begin
  perform ana_private.lock_season();
  select * into s from ana_private.drop_settings where season_id = 'december-2026';
  select st.* into live from ana_private.stream st join ana_private.season se on se.id = st.season_id
    where st.season_id = s.season_id and st.ended_at is null and now() < se.ends_at
      and now() < st.started_at + interval '24 hours';
  if not found then return jsonb_build_object('result','no-stream'); end if;
  if p_auto and (not s.auto_enabled or live.next_drop_at > now()) then return jsonb_build_object('result','not-due'); end if;
  if (select count(*) from ana_private.drop_win where season_id = s.season_id and stream_id = live.twitch_stream_id) >= s.max_per_stream
    then return jsonb_build_object('result','stream-limit'); end if;

  select twitch_id into v_winner from ana_private.eligible(live.twitch_stream_id)
    order by -ln(ana_private.random_unit()) / (1 + sqrt(visits::double precision)) limit 1;
  if v_winner is not null then
    select r.* into v_reward from ana_private.reward r where r.season_id = s.season_id and r.enabled
      and (r.max_issues is null or ana_private.reward_used(r.id) < r.max_issues)
      order by -ln(ana_private.random_unit()) / r.weight limit 1;
  end if;

  if v_winner is null or v_reward.id is null then
    if p_auto then
      update ana_private.stream set next_drop_at = now() + interval '5 minutes'
        where season_id = s.season_id and twitch_stream_id = live.twitch_stream_id;
    end if;
    return jsonb_build_object('result',case when v_winner is null then 'no-viewers' else 'no-rewards' end);
  end if;

  v_code := ana_private.issue_reward(v_winner,v_reward.id,'drop');
  insert into ana_private.drop_win(season_id,twitch_id,stream_id,code)
    values(s.season_id,v_winner,live.twitch_stream_id,v_code);
  update ana_private.stream set next_drop_at = ana_private.next_drop(now(),s.auto_from,s.auto_to)
    where season_id = s.season_id and twitch_stream_id = live.twitch_stream_id;
  return jsonb_build_object('result','drawn','twitch_id',v_winner,'title',v_reward.title);
end $$;

create function public.ana_admin_draw() returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  return ana_private.draw(false);
end $$;

create function public.ana_admin_drop() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_stream text;
begin
  perform ana_private.require_admin();
  select twitch_stream_id into v_stream from ana_private.stream
    where season_id = 'december-2026' and ended_at is null and now() < started_at + interval '24 hours'
      and now() < (select ends_at from ana_private.season where id = 'december-2026');
  return jsonb_build_object(
    'settings',(select to_jsonb(s) from ana_private.drop_settings s where season_id = 'december-2026'),
    'live',(select to_jsonb(st) from ana_private.stream st where season_id = 'december-2026' and twitch_stream_id = v_stream),
    'eligible',(select count(*) from ana_private.eligible(v_stream)),
    'draws',(select count(*) from ana_private.drop_win where season_id = 'december-2026' and stream_id = v_stream),
    'wins',coalesce((select jsonb_agg(to_jsonb(w) order by w.won_at desc) from (
      select d.won_at,d.twitch_id,d.stream_id,v.nickname,r.title
        from ana_private.drop_win d join ana_private.reward_issue i on i.code = d.code
        join ana_private.reward r on r.id = i.reward_id left join ana_private.viewer v on v.twitch_id = d.twitch_id
        where d.season_id = 'december-2026' order by d.won_at desc limit 25) w),'[]'::jsonb));
end $$;

create function public.ana_admin_drop_settings(p_visits integer,p_messages integer,p_recent integer,
  p_limit integer,p_auto boolean,p_from integer,p_to integer,p_bots text[]) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  perform ana_private.lock_season();
  if exists(select 1 from unnest(p_bots) b where b is null or b !~ '^[0-9]{1,30}$') then
    raise exception 'Укажите числовые Twitch ID ботов.';
  end if;
  update ana_private.stream set next_drop_at = ana_private.next_drop(greatest(started_at,now()),p_from,p_to)
    where season_id = 'december-2026' and ended_at is null and exists (
      select 1 from ana_private.drop_settings where season_id = 'december-2026'
        and (auto_from,auto_to,auto_enabled) is distinct from (p_from,p_to,p_auto));
  update ana_private.drop_settings set min_visits = p_visits,min_messages = p_messages,recent_minutes = p_recent,
    max_per_stream = p_limit,auto_enabled = p_auto,auto_from = p_from,auto_to = p_to,bot_ids = p_bots
    where season_id = 'december-2026';
end $$;

create function public.ana_admin_viewers(p_query text default '', p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform ana_private.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object(
    'twitch_id',v.twitch_id,'nickname',v.nickname,'avatar',v.avatar,
    'visits',(select count(*) from ana_private.visit where season_id = 'december-2026' and twitch_id = v.twitch_id),
    'messages',(select coalesce(sum(counted),0) from ana_private.chat_activity where season_id = 'december-2026' and twitch_id = v.twitch_id),
    'last_active',(select max(last_at) from ana_private.chat_activity where season_id = 'december-2026' and twitch_id = v.twitch_id),
    'achievements',coalesce((select jsonb_agg(title order by granted_at desc) from ana_private.achievement
      where season_id = 'december-2026' and twitch_id = v.twitch_id),'[]'::jsonb),
    'rewards',coalesce((select jsonb_agg(r.title order by i.created_at desc) from ana_private.reward_issue i
      join ana_private.reward r on r.id = i.reward_id
      where i.season_id = 'december-2026' and i.twitch_id = v.twitch_id and i.status <> 'void'),'[]'::jsonb),
    'drop_status',case when exists(select 1 from ana_private.drop_win where season_id = 'december-2026' and twitch_id = v.twitch_id)
      then 'won' when v.twitch_id in (select e.twitch_id from ana_private.eligible(
        (select twitch_stream_id from ana_private.stream where season_id = 'december-2026' and ended_at is null
          and now() < started_at + interval '24 hours'
          and now() < (select ends_at from ana_private.season where id = 'december-2026'))) e)
      then 'eligible' else 'waiting' end) order by lower(v.nickname),v.twitch_id)
    from (select * from ana_private.viewer where strpos(lower(nickname),lower(btrim(p_query))) > 0
      or strpos(twitch_id,btrim(p_query)) > 0 order by lower(nickname),twitch_id limit 25 offset greatest(p_offset,0)) v),
    '[]'::jsonb);
end $$;

create function ana_private.tick() returns void
language plpgsql set search_path = ''
as $$
begin
  perform ana_private.draw(true);
  delete from ana_private.twitch_receipt where received_at < now() - interval '2 days';
end $$;

revoke execute on function public.ana_ingest_twitch(text,text,timestamptz,jsonb),public.ana_admin_draw(),
  public.ana_admin_drop(),public.ana_admin_drop_settings(integer,integer,integer,integer,boolean,integer,integer,text[]),
  public.ana_admin_viewers(text,integer) from public, anon, authenticated;
grant execute on function public.ana_ingest_twitch(text,text,timestamptz,jsonb) to service_role;
grant execute on function public.ana_admin_draw(),public.ana_admin_drop(),
  public.ana_admin_drop_settings(integer,integer,integer,integer,boolean,integer,integer,text[]),
  public.ana_admin_viewers(text,integer) to authenticated;

commit;
