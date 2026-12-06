# ANA CLUB · December Event 2026

Сезонный сайт для зрителей Twitch-канала [anawakeup](https://www.twitch.tv/anawakeup). Написан на HTML, CSS и JavaScript. Сайт работает без сборки и установки npm-пакетов.

## Запуск

Из корня репозитория запустите статический сервер:

```sh
python3 -m http.server 3000
```

Откройте [localhost:3000](http://localhost:3000/). Разделы открываются по ссылкам `#events`, `#rewards` и `#profile`. Сервер нужен для загрузки JavaScript-модулей.

С пустой конфигурацией сайт показывает демо-данные. Ивенты и их статусы доступны гостю. В профиле можно включить демо-профиль, в Time Capsule — попробовать форму письма, а в наградах — посмотреть оба состояния Secret Drop. Демо-выбор украшения и черновик капсулы хранятся в памяти вкладки до перезагрузки. Демо-профиль не создаёт сессию Twitch, а подарок не содержит награды или промокода.

## GitHub Pages

После согласования изменений в настройках репозитория откройте **Settings → Pages → Deploy from a branch**, затем выберите согласованную ветку и папку **/ (root)**. Для данного репозитория ожидаемый адрес проекта — `https://anasteziyaleks-dotcom.github.io/ana-club/`. Все пути к ресурсам относительные, а переходы между разделами используют фрагменты URL. Файл `.nojekyll` позволяет обслуживать статику напрямую.

## Подключение Supabase

1. В `js/config.js` заполните `supabaseUrl` и `supabasePublishableKey` публичным URL проекта и publishable key. Два пустых поля включают демо-режим. Используйте Row Level Security (RLS) для таблиц, доступных через Data API. Секрет Twitch, secret key и `service_role` держите только в серверных настройках.
2. В **Authentication → URL Configuration** Supabase задайте **Site URL** для опубликованного сайта. Добавьте точные адреса возврата в **Redirect URLs**, включая `http://localhost:3000/` и конечный URL GitHub Pages с завершающим слэшем. Для предпросмотра отдельно добавьте его доверенный URL, если там требуется OAuth.
3. Проверьте, что в **Authentication → Providers → Twitch** включён существующий провайдер, а в настройках приложения Twitch указан callback Supabase `https://<project-ref>.supabase.co/auth/v1/callback`. Приложение использует Twitch OAuth с PKCE через Supabase JS и отображает ник и аватар из метаданных сессии.
4. Для публичных статусов создайте или сопоставьте таблицу `season_events` с полями `season_id`, `event_id`, `status` и `unlocked`. Значения `event_id` берутся из `js/data.js`. Например, базовую таблицу можно создать следующей миграцией:

```sql
create table public.season_events (
  season_id text not null,
  event_id text not null,
  status text not null default 'planned'
    check (status in ('planned', 'live', 'done')),
  unlocked boolean not null default false,
  primary key (season_id, event_id),
  check (event_id <> 'december-finale' or unlocked or status = 'planned')
);

alter table public.season_events enable row level security;
revoke all on table public.season_events from anon, authenticated;
grant select (season_id, event_id, status, unlocked)
  on public.season_events to anon, authenticated;
create policy "Read December 2026 event states"
  on public.season_events for select to anon, authenticated
  using (season_id = 'december-2026');
```

При успешном запросе отсутствующая запись означает «Запланирован». Для открытия December Finale сервер должен установить `unlocked = true`. Карточки сохраняют порядок из каталога, поэтому финал всегда отображается последним. При ошибке загрузки сайт показывает сообщение о сбое.

### Серверный этап

`js/service.js` — граница между интерфейсом, Supabase и будущими Edge Functions. Приватные данные можно получать через RLS с привязкой к `auth.uid()`, а операции записи проводить через серверные функции. Twitch ID для выдачи наград должен подтверждаться сервером по проверенной OAuth-идентичности. Клиентская сессия используется для отображения профиля.

| Зона | Будущие данные и операции |
| --- | --- |
| Профиль | Посещения, достижения, выданные награды и история промокодов доступны только владельцу. |
| Капсула времени | Хранение письма и статуса по пользователю и сезону. Сервер проверяет право записи и открывает письма в декабре 2027 года. |
| Secret Drop | Сервер проверяет Twitch-идентичность, несколько посещений и активность чата на текущем стриме. Для выбора применяется вес за регулярные посещения и ограничение вклада повторных сообщений. Уникальность победителя за сезон закрепляется ограничением базы. Выбор победителя и запись награды происходят атомарно. Одноразовый код привязан к Twitch ID и помечается использованным на сервере. |
| Защищённая панель | Серверные функции управляют статусами и финалом, наградами, запуском Secret Drop, просмотром активности, ручной выдачей достижений и капсулой. Каждая операция проверяет право администратора по доверенному источнику ролей и записывает результат в журнал. |

Текущая версия подключает только публичные статусы и Twitch OAuth при наличии конфигурации. Посещения, награды, промокоды и письма ожидают серверного хранилища. Twitch Chat, DonationAlerts и PocketFriends относятся к следующим этапам.

## Структура

- `index.html`, `styles.css` — оболочка и адаптивные стили.
- `js/app.js` — навигация, карточки, диалоги, награды и профиль.
- `js/data.js` — каталог сезона, постоянные активности и демо-профиль.
- `js/service.js`, `js/config.js` — доступ к Supabase и публичная конфигурация.
- `assets/` — иллюстрация, локальные шрифты Manrope и Bricolage Grotesque, иконки Phosphor и лицензии.
- `.nojekyll` — обслуживание проекта как статики в GitHub Pages.
