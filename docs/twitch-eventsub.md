# Подключение Twitch EventSub

EventSub получает начало и конец стрима и сообщения чата. Настройка выполняется отдельно от обычного входа зрителей через Twitch. Используйте существующий Twitch Client ID или отдельное приложение для EventSub. Внутри следующих шагов авторизация пользователя и app access token должны принадлежать одному Twitch-приложению.

## 1. ID канала и разрешение для чтения

1. Установите официальный Twitch CLI и выполните `twitch configure` на своём компьютере. Введите Client ID и Client Secret в CLI, не в чате и не в файлах сайта.
2. Выполните `twitch api get /users -q login=anawakeup`. Проверьте, что в ответе поля `login` и `id` соответствуют каналу, и сохраните числовой `id`. Он нужен для записи владельца в [README](../README.md#подключение-существующего-проекта-supabase), настройки Edge Function и всех подписок. [Twitch API Get Users](https://dev.twitch.tv/docs/api/reference/#get-users)
3. Для простого варианта канал `anawakeup` одновременно выступает читателем чата. В Twitch Developer Console добавьте **дополнительный** OAuth Redirect URL `http://localhost:3000` для Twitch CLI. Существующий callback Supabase сохраните. Освободите локальный порт 3000 на время этого шага, если там работает сайт.
4. Выполните `twitch token --user-token --scopes 'user:read:chat user:bot'` и подтвердите доступ в браузере как `anawakeup`. Это привязывает разрешение к Client ID. CLI показывает токены в вашем терминале. Храните их приватно. В этом варианте `TWITCH_CHAT_READER_ID` равен ID канала. При использовании отдельного читателя дайте ему эти же разрешения и роль модератора канала либо выдайте приложению `channel:bot` от имени владельца. [Twitch CLI Token](https://dev.twitch.tv/docs/cli/token-command/) · [Авторизация для событий чата](https://dev.twitch.tv/docs/eventsub/reference/chat#channel-chat-message)

## 2. Edge Function и серверный секрет

1. Примените миграции и установите ID канала в Supabase по README.
2. Создайте отдельный случайный секрет, например `openssl rand -hex 32`. В Supabase **Edge Functions → Secrets** задайте:
   - `TWITCH_EVENTSUB_SECRET` — значение созданного секрета.
   - `TWITCH_BROADCASTER_ID` — подтверждённый числовой ID канала.
   - `TWITCH_CHAT_READER_ID` — числовой ID читателя чата.
3. Выполните `supabase login` и разверните функцию из корня проекта:

   ```sh
   supabase functions deploy twitch-eventsub --project-ref YOUR_PROJECT_REF
   ```

   Для `twitch-eventsub` в `supabase/config.toml` задано `verify_jwt = false`: Twitch не отправляет JWT Supabase. Функция проверяет HMAC-SHA256 сырого тела, отметку времени, канал и читателя. Для RPC она использует встроенные серверные секреты Supabase. [Настройка Edge Functions](https://supabase.com/docs/guides/functions/function-configuration) · [Подпись webhook Twitch](https://dev.twitch.tv/docs/eventsub/handling-webhook-events/)

## 3. Подписки Twitch

Callback — URL, который показывает Supabase для развёрнутой функции, обычно `https://<project-ref>.supabase.co/functions/v1/twitch-eventsub`. Зарегистрируйте три подписки версии `1`: `stream.online`, `stream.offline` и `channel.chat.message`. Twitch требует **app access token** для webhook. Следующий скрипт для собственного терминала запрашивает секреты скрытым вводом и использует их только для запросов к Twitch. Он печатает статусы подписок, без токенов и секретов. При HTTP 409 проверьте список подписок и существующий callback перед заменой подписки. [Управление подписками EventSub](https://dev.twitch.tv/docs/eventsub/manage-subscriptions/)

```sh
python3 - <<'PY'
import getpass
import json
import urllib.error
import urllib.parse
import urllib.request

client_id = input("Twitch Client ID: ").strip()
client_secret = getpass.getpass("Twitch Client Secret: ")
webhook_secret = getpass.getpass("TWITCH_EVENTSUB_SECRET: ")
channel = input("Twitch ID канала: ").strip()
reader = input("Twitch ID читателя: ").strip()
callback = input("HTTPS URL Edge Function: ").strip()

def call(url, *, data=None, headers=None):
    with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers or {}), timeout=20) as res:
        return json.load(res)

try:
    token = call("https://id.twitch.tv/oauth2/token", data=urllib.parse.urlencode({
        "client_id": client_id, "client_secret": client_secret, "grant_type": "client_credentials",
    }).encode())["access_token"]
except urllib.error.HTTPError as exc:
    raise SystemExit(f"Не удалось создать app access token: HTTP {exc.code}") from None

headers = {"Authorization": "Bearer " + token, "Client-Id": client_id, "Content-Type": "application/json"}
subscriptions_url = "https://api.twitch.tv/helix/eventsub/subscriptions"
for event in ("stream.online", "stream.offline", "channel.chat.message"):
    condition = {"broadcaster_user_id": channel}
    if event == "channel.chat.message":
        condition["user_id"] = reader
    try:
        rows = call(subscriptions_url, headers=headers, data=json.dumps({
            "type": event, "version": "1", "condition": condition,
            "transport": {"method": "webhook", "callback": callback, "secret": webhook_secret},
        }).encode())["data"]
        for row in rows:
            print(row["type"], row["status"], row["id"])
    except urllib.error.HTTPError as exc:
        print(event, f"HTTP {exc.code}")
PY
```

После challenge проверьте, что у всех трёх подписок нужного callback статус `enabled`. Список можно получить через `twitch api get /eventsub/subscriptions` под тем же Client ID. Запустите **новую** трансляцию в пределах сезона после настройки подписок. Попросите зарегистрированного зрителя отправить несколько разных сообщений с интервалом не менее 8 секунд и проверьте панель. Проверьте, что после окончания эфир пропал из «Текущей трансляции». Публичный сайт обновит личный подарок у победителя при возврате во вкладку или в течение 30 секунд.

## 4. Автозапуск Secret Drop

Включите **Supabase Cron (pg_cron)** в проекте. Под владельцем миграций добавьте задачу через **SQL Editor**:

```sql
select cron.schedule(
  'ana-club-secret-drop',
  '* * * * *',
  'select ana_private.tick()'
);
```

В панели под **Secret Drop** включите автозапуск и сохраните диапазон минут. При старте стрима сервер выбирает момент в интервале, по умолчанию 20–90 минут. Cron проверяет расписание раз в минуту. Если по истечении времени нет кандидата или награды, следующая попытка через 5 минут, пока трансляция активна. Смена окна или переключение автозапуска на активной трансляции пересчитывает срок от текущего момента. Если разрешено несколько победителей за стрим, следующий автоматический момент отсчитывается от предыдущего успешного розыгрыша. Ручной запуск подчиняется тем же правилам допуска и лимитам. [Supabase Cron](https://supabase.com/docs/guides/cron)

## Что засчитывается

Сохраняются счётчик, отметка времени и отпечаток нормализованного сообщения для устранения дублей. Текст чата не пишется в базу. Первый засчитанный чат на отдельной трансляции отмечает одно посещение зарегистрированного зрителя. История до регистрации не начисляется. Команды с `!` или `/`, повторы, сообщения чаще одного за 8 секунд, сообщения из чужого общего чата, сообщения владельца и известных ботов исключаются. Добавьте Twitch ID ботов канала в настройках Secret Drop. Неотмеченных ботов фильтры могут пропустить. Чат подтверждает участие, фактическое время просмотра он не измеряет.
