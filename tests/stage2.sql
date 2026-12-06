\set owner '00000000-0000-0000-0000-000000000101'
\set viewer '00000000-0000-0000-0000-000000000202'
\set other '00000000-0000-0000-0000-000000000303'
\set bot '00000000-0000-0000-0000-000000000404'

insert into auth.users values (:'owner'),(:'viewer'),(:'other'),(:'bot');
insert into auth.identities(user_id,provider,provider_id,identity_data) values
  (:'owner','twitch','101','{"preferred_username":"anas-test","avatar_url":"https://example.com/avatar.png"}'),
  (:'viewer','twitch','202','{"preferred_username":"anawakeup","sub":"101","provider_id":"101"}'),
  (:'other','twitch','303','{"preferred_username":"Viewer2027"}'),
  (:'bot','twitch','404','{"preferred_username":"known-bot"}');
insert into ana_private.channel(twitch_id) values ('101');
update ana_private.season set starts_at = now()-interval '1 day',ends_at = now()+interval '1 day';
-- Make capsule tests independent of the clock in an isolated fixture.
alter table ana_private.season drop constraint season_capsule_opens_at_check;
update ana_private.season set capsule_opens_at = now()+interval '1 day';

set role anon;
select test_assert((select count(*)=12 from ana_events()),'anon can list public events');
select test_assert((select count(*)=1 from ana_events() where status='done'),'v1 statuses imported');
select test_assert(not has_function_privilege('public.ana_account()','EXECUTE'),'anon cannot access account');
select test_assert(not has_schema_privilege('ana_private','USAGE'),'anon cannot access storage');
reset role;

set role authenticated;
set request.jwt.claim.sub to :'viewer';
select test_assert((select ana_register()->>'twitch_id')='202','OAuth identity ID takes precedence over display data');
select test_assert(not ana_is_admin(),'impostor display name is not owner');
select test_assert(not has_function_privilege('public.ana_ingest_twitch(text,text,timestamptz,jsonb)','EXECUTE'),'viewer cannot fabricate chat');
select test_assert(not has_schema_privilege('ana_private','USAGE'),'viewer cannot edit storage');
do $$
begin
  begin
    perform ana_admin_event('delete','mystery-bag',null,null,null,null,null);
    raise exception 'viewer deleted an event';
  exception when insufficient_privilege then null;
  end;
  begin
    perform ana_admin_issue('202',gen_random_uuid(),true);
    raise exception 'viewer attempted self-issuance';
  exception when insufficient_privilege then null;
  end;
  begin
    perform ana_admin_draw();
    raise exception 'viewer drew a prize';
  exception when insufficient_privilege then null;
  end;
  begin
    perform ana_admin_viewers('',0);
    raise exception 'viewer obtained the roster';
  exception when insufficient_privilege then null;
  end;
  begin
    perform ana_admin_viewer_credit('202','visit','forged');
    raise exception 'viewer attempted self-credit';
  exception when insufficient_privilege then null;
  end;
end $$;

set request.jwt.claim.sub to :'other';
select ana_register();
set request.jwt.claim.sub to :'bot';
select ana_register();
set request.jwt.claim.sub to :'owner';
select test_assert((ana_register()->>'avatar')='https://example.com/avatar.png' and ana_is_admin(),
  'owner checked by verified Twitch ID');

select ana_admin_event('update','mystery-bag','Mystery Bag','Обновление','Описание','live',true);
select ana_admin_event('up','mystery-bag',null,null,null,null,null);
select test_assert((select status='live' and sort_order=1 from ana_events() where event_id='mystery-bag'),
  'admin can change status backwards and move event');
select ana_admin_event('create',null,'Новое событие','Краткое описание','Полное описание','planned',false);
select test_assert((select count(*)=13 from ana_events()),'admin can create events');
select ana_admin_event('delete',(select event_id from ana_events() where title='Новое событие'),null,null,null,null,null);
select ana_admin_event('update','december-finale','December Finale','Финал','Описание','live',true);
select test_assert((select unlocked and status='live' from ana_events() order by sort_order desc limit 1),'finale opened and last');
select ana_admin_event('update','december-finale','December Finale','Финал','Описание','live',false);
select test_assert((select not unlocked and status='planned' from ana_events() order by sort_order desc limit 1),'finale closed');
select ana_admin_viewer_credit('202','visit','manual-1');
select ana_admin_viewer_credit('202','visit','manual-1');
select ana_admin_viewer_credit('202','visit','manual-2');
select ana_admin_viewer_credit('202','achievement','Первый стрим');
select ana_admin_viewer_credit('303','visit','manual-1');
select ana_admin_viewer_credit('303','visit','manual-2');
select test_assert(jsonb_array_length(ana_admin_viewers('wake',0))=1,'viewer search');
select ana_admin_capsule(true);
select ana_admin_drop_settings(3,5,15,1,false,20,90,array['404']);
reset role;

set role authenticated;
set request.jwt.claim.sub to :'viewer';
select test_assert((select status='live' from ana_events() where event_id='mystery-bag'),'event saved across calls');
select test_assert((ana_account()->>'visits')::int=2,'manual visits deduplicated');
select ana_save_capsule('Послание участника A');
select test_assert((ana_capsule()->>'saved')::boolean and ana_capsule()->>'message' is null,'own letter sealed');
set request.jwt.claim.sub to :'other';
select test_assert(not (ana_capsule()->>'saved')::boolean and ana_capsule()->>'message' is null,'cannot read another letter');
reset role;

begin;
update ana_private.season set capsule_opens_at = now()-interval '1 second';
set local role authenticated;
set local request.jwt.claim.sub to :'viewer';
select test_assert(ana_capsule()->>'message' = 'Послание участника A','own opened letter visible');
set local request.jwt.claim.sub to :'other';
select test_assert(ana_capsule()->>'message' is null,'other opened letter private');
rollback;

set role authenticated;
set request.jwt.claim.sub to :'owner';
select ana_admin_capsule(false);
set request.jwt.claim.sub to :'viewer';
do $$
begin
  begin
    perform ana_save_capsule('late');
    raise exception 'letter changed after reception closed';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'Приём посланий закрыт.' then raise; end if;
  end;
end $$;
reset role;

-- Use exactly one prize in the test draw, with a single slot.
update ana_private.reward set enabled = false;
update ana_private.reward set enabled = true,max_issues = 1 where title = 'Заказ трека';
set role service_role;
select test_assert(ana_ingest_twitch('online-1','stream.online',now()-interval '4 minutes',
  jsonb_build_object('broadcaster_user_id','101','id','stream-1','started_at',now()-interval '5 minutes'))='online','stream start');
select test_assert(ana_ingest_twitch('online-1','stream.online',now()-interval '4 minutes',
  jsonb_build_object('broadcaster_user_id','101','id','stream-1','started_at',now()-interval '5 minutes'))='duplicate','EventSub retry');
reset role;

set role authenticated;
set request.jwt.claim.sub to :'owner';
select test_assert(ana_admin_draw()->>'result'='no-viewers','no eligible viewer produces no draw');
reset role;

set role service_role;
select test_assert(ana_ingest_twitch('bot','channel.chat.message',now()-interval '120 seconds',
  '{"broadcaster_user_id":"101","chatter_user_id":"404","message_id":"bot1","message":{"text":"hello from bot"}}')='filtered','known bot ignored');
select test_assert(ana_ingest_twitch('command','channel.chat.message',now()-interval '120 seconds',
  '{"broadcaster_user_id":"101","chatter_user_id":"202","message_id":"cmd","message":{"text":" !commands"}}')='filtered','command ignored');
select test_assert(ana_ingest_twitch('shared','channel.chat.message',now()-interval '120 seconds',
  '{"broadcaster_user_id":"101","source_broadcaster_user_id":"999","chatter_user_id":"202","message_id":"shared","message":{"text":"Another channel"}}')='filtered','shared chat ignored');
select test_assert(ana_ingest_twitch('a0','channel.chat.message',now()-interval '110 seconds',
  '{"broadcaster_user_id":"101","chatter_user_id":"202","message_id":"m0","message":{"text":"Первое сообщение"}}')='counted','first message credited');
select test_assert(ana_ingest_twitch('spam','channel.chat.message',now()-interval '109 seconds',
  '{"broadcaster_user_id":"101","chatter_user_id":"202","message_id":"spam","message":{"text":"Too fast"}}')='rate-limited','rate limit');
select test_assert(ana_ingest_twitch('repeat','channel.chat.message',now()-interval '100 seconds',
  '{"broadcaster_user_id":"101","chatter_user_id":"202","message_id":"repeat","message":{"text":"  ПЕРВОЕ   сообщение!!!"}}')='duplicate-message','normalized repeats ignored');
select test_assert(result='counted','distinct chat message credited') from (
  select ana_ingest_twitch('a'||n,'channel.chat.message',now()-make_interval(secs => 95-n*10),
    jsonb_build_object('broadcaster_user_id','101','chatter_user_id','202','message_id','m'||n,
      'message',jsonb_build_object('text','Дополнительное сообщение '||n))) result
  from generate_series(1,4) n) attempts;
reset role;

set role authenticated;
set request.jwt.claim.sub to :'owner';
select test_assert((ana_admin_viewers('wake',0)->0->>'messages')::int=5,'only qualifying messages counted');
select test_assert((ana_admin_viewers('wake',0)->0->>'visits')::int=3,'one chat visit credited for five messages');
select test_assert(ana_admin_draw()->>'twitch_id'='202','only eligible viewer wins');
select test_assert(ana_admin_draw()->>'result'='stream-limit','per-stream limit');
select code from jsonb_to_recordset(ana_admin_codes('',0)) as i(code text,source text) where source='drop' \gset drop_
set request.jwt.claim.sub to :'other';
select test_assert(ana_account()->>'gift' is null and jsonb_array_length(ana_account()->'codes')=0,'other account has no gift or code');
select set_config('ana.test_code', :'drop_code', false);
do $$
begin
  begin
    perform ana_redeem(current_setting('ana.test_code'));
    raise exception 'wrong Twitch ID activated a promo';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'Код недоступен или уже активирован.' then raise; end if;
  end;
end $$;
set request.jwt.claim.sub to :'viewer';
select test_assert((ana_account()->'gift'->>'opened')::boolean=false and jsonb_array_length(ana_account()->'codes')=0,'closed gift conceals code');
select ana_open_gift();
select test_assert((ana_account()->'gift'->>'opened')::boolean and ana_account()->'codes'->0->>'code'=:'drop_code','opening reveals personal reward');
select test_assert(ana_redeem(:'drop_code')='Заказ трека','owner activates personal code');
set request.jwt.claim.sub to :'owner';
select ana_admin_code_status(:'drop_code','fulfilled');
reset role;

set role service_role;
select test_assert(ana_ingest_twitch('off-1','stream.offline',now()-interval '38 seconds','{"broadcaster_user_id":"101"}')='offline','stream ends');
select test_assert(ana_ingest_twitch('online-2','stream.online',now()-interval '36 seconds',
  jsonb_build_object('broadcaster_user_id','101','id','stream-2','started_at',now()-interval '37 seconds'))='online','next stream starts');
select test_assert(ana_ingest_twitch('old-off','stream.offline',now()-interval '40 seconds','{"broadcaster_user_id":"101"}')='old-transition','stale offline ignored');
reset role;
-- Give both viewers qualifying activity in stream 2 for a deterministic eligibility test.
insert into ana_private.visit values
  ('december-2026','202','stream-2',now(),'chat'),('december-2026','303','stream-2',now(),'chat');
insert into ana_private.chat_activity values
  ('december-2026','stream-2','202',5,now()),('december-2026','stream-2','303',5,now());

set role authenticated;
set request.jwt.claim.sub to :'owner';
select test_assert(ana_admin_viewers('wake',0)->0->>'drop_status'='won','winner excluded for entire season');
select test_assert(ana_admin_drop()->>'eligible'='1','only viewer without previous win eligible');
select test_assert(ana_admin_draw()->>'result'='no-rewards','exhausted inventory produces no draw');
reset role;

-- Independent inventory to test competing requests, redemption, and fulfillment.
insert into ana_private.reward(season_id,title,description,rarity,weight,max_issues)
  values('december-2026','Race reward','Only one spot','rare',1,1);
