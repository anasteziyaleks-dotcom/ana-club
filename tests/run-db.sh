#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

container="ana-v2-db-$$"
scratch=$(mktemp -d)
trap 'docker stop "$container" >/dev/null 2>&1 || true; rm -rf "$scratch"' EXIT
docker run --rm -d --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
ready=false
for ((attempt=0; attempt<40; attempt++)); do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres; then ready=true; break; fi
  sleep 1
done
if [[ "$ready" != true ]]; then echo 'PostgreSQL did not start.' >&2; exit 1; fi

db() { docker exec -i "$container" psql -X -U postgres -qAt -v ON_ERROR_STOP=1 "$@"; }
db < tests/bootstrap.sql
for migration in supabase/migrations/*.sql; do db < "$migration"; done
db < tests/stage2.sql

parallel() {
  local first_pid second_pid first_status=0 second_status=0
  db >"$scratch/first" 2>"$scratch/first-error" <<< "begin; $1 do \$\$ begin perform pg_sleep(0.25); end \$\$; commit;" & first_pid=$!
  db >"$scratch/second" 2>"$scratch/second-error" <<< "begin; $2 do \$\$ begin perform pg_sleep(0.25); end \$\$; commit;" & second_pid=$!
  wait "$first_pid" || first_status=$?
  wait "$second_pid" || second_status=$?
  successes=$(( (first_status == 0) + (second_status == 0) ))
}

owner="set role authenticated; set request.jwt.claim.sub to '00000000-0000-0000-0000-000000000101';"
viewer="set role authenticated; set request.jwt.claim.sub to '00000000-0000-0000-0000-000000000202';"
reward="(select (r->>'id')::uuid from jsonb_array_elements(ana_admin_rewards()) r where r->>'title'='Race reward')"

parallel "$owner select ana_admin_issue('202',$reward,false);" "$owner select ana_admin_issue('303',$reward,false);"
[[ $successes == 1 ]]
grep -q 'лимит исчерпан' "$scratch"/*-error
db <<< "select test_assert(count(*)=1,'last stock reserved once') from ana_private.reward_issue i join ana_private.reward r on i.reward_id=r.id where r.title='Race reward';"
code=$(cat "$scratch/first" "$scratch/second")
[[ $code =~ ^[A-F0-9]{32}$ ]]
holder=$(db <<< "select twitch_id from ana_private.reward_issue where code='$code';")
if [[ $holder == 303 ]]; then viewer="set role authenticated; set request.jwt.claim.sub to '00000000-0000-0000-0000-000000000303';"; fi
parallel "$viewer select ana_redeem('$code');" "$viewer select ana_redeem('$code');"
[[ $successes == 1 ]]
grep -q 'уже активирован' "$scratch"/*-error

# Releasing a reservation restores stock. A draw then claims it only once.
db <<< "$owner select ana_admin_code_status('$code','void');"
parallel "$owner select ana_admin_draw()->>'result';" "$owner select ana_admin_draw()->>'result';"
[[ $successes == 2 ]]
[[ $(sort "$scratch/first" "$scratch/second") == $'drawn\nstream-limit' ]]
db <<< "select test_assert(count(*)=2 and count(distinct twitch_id)=2,'one winner per viewer and season') from ana_private.drop_win;"

# Cron path picks only a due stream and respects the same limits and atomic allocation.
db <<< "update ana_private.drop_settings set auto_enabled=true,max_per_stream=2;
  update ana_private.stream set next_drop_at=now()-interval '1 minute' where ended_at is null;
  select ana_private.tick();
  select test_assert(next_drop_at>now(),'no candidate rescheduled after a due auto attempt')
    from ana_private.stream where ended_at is null;"

db <<'SQL'
insert into auth.users values('00000000-0000-0000-0000-000000000505');
insert into auth.identities(user_id,provider,provider_id,identity_data)
  values ('00000000-0000-0000-0000-000000000505','twitch','505','{"preferred_username":"Auto viewer"}');
set role authenticated;
set request.jwt.claim.sub to '00000000-0000-0000-0000-000000000505';
select ana_register();
reset role;
insert into ana_private.reward(season_id,title,description,rarity,weight,max_issues)
  values('december-2026','Auto draw reward','Only one spot','rare',1,1);
insert into ana_private.visit values ('december-2026','505','manual-1',now(),'manual'),
  ('december-2026','505','manual-2',now(),'manual'),('december-2026','505','stream-2',now(),'chat');
insert into ana_private.chat_activity values ('december-2026','stream-2','505',5,now());
select ana_private.tick();
select test_assert(not exists(select 1 from ana_private.drop_win where twitch_id='505'),'auto draw waits until due');
update ana_private.stream set next_drop_at=now()-interval '1 minute' where ended_at is null;
select ana_private.tick();
select test_assert(count(*)=1,'due auto draw issues one reward') from ana_private.drop_win where twitch_id='505';
SQL

echo 'PASS PostgreSQL migrations, roles, private data, Twitch activity, draw, stock and concurrent redemption'
