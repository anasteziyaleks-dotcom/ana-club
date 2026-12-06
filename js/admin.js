import { statuses } from './data.js';
import { getSessionProfile, isDemo, listEvents, rpc, signIn, watchSignOut } from './service.js';
import { codeStatus, escapeHtml as e, formatDate } from './text.js';

const panel = document.querySelector('#admin-panel');
const access = document.querySelector('#admin-access');
const nav = document.querySelector('#admin-nav');
const content = document.querySelector('#admin-content');
const feedback = document.querySelector('#admin-feedback');
const routes = ['events', 'viewers', 'drop', 'codes', 'rewards', 'capsule'];
const filters = { codes: { query: '', offset: 0 }, viewers: { query: '', offset: 0 } };
let authorized = false;
let loadId = 0;
let saving = false;

const rarities = { common: 'Обычная', rare: 'Редкая', epic: 'Эпическая', legendary: 'Легендарная' };
const drawResults = {
  'no-stream': 'Активная трансляция Twitch не обнаружена.',
  'no-viewers': 'Сейчас нет подходящих зрителей.',
  'no-rewards': 'В каталоге нет доступных наград.',
  'stream-limit': 'Лимит Secret Drop для этой трансляции уже достигнут.',
};
const dropStatuses = { won: 'Уже победил', eligible: 'Допущен', waiting: 'Условия ещё не выполнены' };

const card = (body) => `<div class="glass content-card">${body}</div>`;
const submit = (label) => `<button type="submit" class="button button-light">${label}</button>`;
const action = (name, label, id, disabled = false) => `<button type="button" class="button button-outline"
  data-action="${name}" data-id="${e(id)}"${disabled ? ' disabled' : ''}>${label}</button>`;
const labeled = (label, control) => `<label>${label}${control}</label>`;
const text = (label, name, value = '', props = 'required') =>
  labeled(label, `<input name="${name}" value="${e(value)}" ${props}>`);
const area = (label, name, value = '', max = 1000, required = true) =>
  labeled(label, `<textarea name="${name}" maxlength="${max}" rows="3"${required ? ' required' : ''}>${e(value)}</textarea>`);
const select = (label, name, values, selected = '') =>
  labeled(label, `<select name="${name}" required>${Object.entries(values).map(([value, title]) =>
    `<option value="${e(value)}"${selected === value ? ' selected' : ''}>${e(title)}</option>`).join('')}</select>`);
const checked = (label, name, value) =>
  `<label class="admin-check"><input type="checkbox" name="${name}"${value ? ' checked' : ''}>${label}</label>`;
const number = (label, name, value, min, max, required = true) =>
  text(label, name, value, `type="number" min="${min}" max="${max}"${required ? ' required' : ''}`);
const form = (name, body, id = '') =>
  `<form class="admin-form" data-form="${name}" data-id="${e(id)}">${body}</form>`;
const details = (title, body) => `<details class="glass content-card admin-row"><summary>${e(title)}</summary>${body}</details>`;

function route() {
  const requested = location.hash.slice(1);
  return routes.includes(requested) ? requested : 'events';
}

function concise(values) {
  return values.length ? `<ul class="admin-panel-list">${values.map((value) => `<li>${e(value)}</li>`).join('')}</ul>` : '—';
}

function rewardChoices(rewards) {
  return { '': 'Выберите награду', ...Object.fromEntries(rewards
    .filter((row) => row.enabled && (row.max_issues === null || row.used < row.max_issues))
    .map((row) => [row.id, row.title])) };
}

function eventForm(event = {}) {
  const locked = event.id === 'december-finale'
    ? checked('Открыть December Finale', 'unlocked', !event.locked) : '';
  return form('event', `
    ${text('Название', 'title', event.title, 'required maxlength="100"')}
    ${text('Короткое описание карточки', 'summary', event.summary, 'required maxlength="160"')}
    ${area('Полное описание', 'details', event.details, 4000)}
    ${select('Статус', 'status', statuses, event.status ?? 'planned')}
    ${locked}
    ${submit(event.id ? 'Сохранить ивент' : 'Добавить ивент')}`, event.id);
}

async function eventsPanel() {
  const events = await listEvents();
  return card('<h2>Добавить ивент</h2>' + eventForm()) + events.map((event, index) => {
    const actions = event.id === 'december-finale' ? ''
      : `<div class="actions">${action('up','Выше',event.id,index === 0)}
        ${action('down','Ниже',event.id,index >= events.length - 2)}${action('delete','Удалить',event.id)}</div>`;
    return details(`${index + 1}. ${event.title} · ${event.locked ? 'Закрыт' : statuses[event.status]}`, eventForm(event) + actions);
  }).join('');
}

function searchAndPages(name, rows) {
  const { query, offset } = filters[name];
  const label = name === 'viewers' ? 'Никнейм или Twitch ID' : 'Промокод, никнейм или Twitch ID';
  return card(`<form class="admin-form admin-search" data-form="search" data-id="${name}">
      ${text(label, 'query', query, 'maxlength="100" type="search"')}${submit('Найти')}
    </form>`) + `<div class="admin-pages">${action('previous','Назад',name,offset === 0)}
      <span>Страница ${1 + offset / 25}</span>${action('next','Далее',name,rows.length < 25)}</div>`;
}

function table(title, headers, rows) {
  return rows.length ? card(`<div class="admin-records" tabindex="0" role="region" aria-label="${title}">
    <table class="admin-table"><caption>${title}</caption><thead><tr>${headers.map((header) => `<th scope="col">${header}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`) : card('<p>Записей нет.</p>');
}

async function viewersPanel() {
  const { query, offset } = filters.viewers;
  const [viewers, rewards] = await Promise.all([
    rpc('ana_admin_viewers', { p_query: query, p_offset: offset }), rpc('ana_admin_rewards'),
  ]);
  const choices = rewardChoices(rewards);
  return searchAndPages('viewers', viewers) + table('Зарегистрированные зрители',
    ['Зритель','Стримы','Сообщения','Последняя активность','Достижения','Награды','Secret Drop','Начисления'],
    viewers.map((viewer) => {
      const id = viewer.twitch_id;
      const avatar = viewer.avatar?.startsWith('https://')
        ? `<img src="${e(viewer.avatar)}" width="32" height="32" alt="" referrerpolicy="no-referrer">` : '';
      return `<tr><td><div class="admin-viewer">${avatar}<div><strong>${e(viewer.nickname)}</strong><br>${e(id)}</div></div></td>
        <td>${viewer.visits}</td><td>${viewer.messages}</td><td>${formatDate(viewer.last_active)}</td>
        <td>${concise(viewer.achievements)}</td><td>${concise(viewer.rewards)}</td><td>${dropStatuses[viewer.drop_status]}</td>
        <td><details><summary>Начислить</summary>
          ${form('visit', text('ID трансляции', 'value', '', 'required maxlength="100"') + submit('Засчитать посещение'), id)}
          ${form('achievement', text('Название достижения', 'value', '', 'required maxlength="100"') + submit('Выдать достижение'), id)}
          ${form('manual', select('Награда', 'reward', choices) + submit('Выдать награду'), id)}
        </details></td></tr>`;
    }));
}

function rewardForm(reward = {}) {
  return form('reward', `
    ${text('Название','title',reward.title,'required maxlength="100"')}
    ${area('Описание','description',reward.description)}
    <div class="admin-columns">
      ${select('Редкость','rarity',rarities,reward.rarity ?? 'common')}
      ${number('Вес выпадения','weight',reward.weight ?? 1,1,100000)}
      ${number('Лимит выдач (пусто — без лимита)','max',reward.max_issues,0,2147483647,false)}
      ${checked('Награда доступна','enabled',reward.enabled ?? true)}
    </div>
    ${submit(reward.id ? 'Сохранить награду' : 'Добавить награду')}`, reward.id);
}

async function rewardsPanel() {
  const rewards = await rpc('ana_admin_rewards');
  return card('<h2>Добавить награду</h2>' + rewardForm()) + rewards.map((reward) =>
    details(`${reward.title} · ${rarities[reward.rarity]} · ${reward.used} / ${reward.max_issues ?? '∞'}${reward.enabled ? '' : ' · отключена'}`,
      rewardForm(reward))).join('');
}

async function codesPanel() {
  const { query, offset } = filters.codes;
  const [codes, rewards] = await Promise.all([
    rpc('ana_admin_codes', { p_query: query, p_offset: offset }), rpc('ana_admin_rewards'),
  ]);
  return card('<h2>Выпустить персональный промокод</h2>' + form('promo',
    text('Twitch ID получателя','twitch_id','','required inputmode="numeric" pattern="[0-9]{1,30}"') +
    select('Награда','reward',rewardChoices(rewards)) + submit('Создать промокод'))) +
    searchAndPages('codes', codes) + table('Проверка промокодов',
      ['Код','Получатель','Награда','Статус','Действия'], codes.map((row) => `
      <tr><td><code>${e(row.code)}</code></td><td>${e(row.nickname || '—')}<br>${e(row.twitch_id)}</td>
        <td>${e(row.title)}</td><td>${codeStatus[row.status]}</td>
        <td><div class="actions">
          ${row.status === 'activated' ? action('fulfilled','Отметить выполненным',row.code) : ''}
          ${['available','activated'].includes(row.status) ? action('void','Аннулировать',row.code) : ''}
        </div></td></tr>`));
}

async function dropPanel() {
  const { settings, live, eligible, draws, wins } = await rpc('ana_admin_drop');
  const limitReached = draws >= settings.max_per_stream;
  return card(`<h2>Текущая трансляция</h2><p>${live
    ? `ID ${e(live.twitch_stream_id)} · допущено зрителей: ${eligible} · розыгрышей: ${draws} / ${settings.max_per_stream}.`
    : 'Активная трансляция не обнаружена через EventSub.'}</p>
    ${live && settings.auto_enabled && !limitReached ? `<p>Ближайшая запланированная проверка: ${formatDate(live.next_drop_at)} (UTC+5).</p>` : ''}
    <div class="actions">${action('draw','Запустить Secret Drop','',!live || limitReached)}</div>`) +
    card('<h2>Условия допуска и автозапуск</h2>' + form('drop', `
      <div class="admin-columns">
        ${number('Минимум посещений','visits',settings.min_visits,1,1000)}
        ${number('Минимум сообщений за стрим','messages',settings.min_messages,1,1000)}
        ${number('Окно активности (мин)','recent',settings.recent_minutes,1,120)}
        ${number('Победителей за стрим','limit',settings.max_per_stream,1,20)}
        ${number('Интервал автозапуска от (мин)','from',settings.auto_from,1,720)}
        ${number('Интервал автозапуска до (мин)','to',settings.auto_to,1,720)}
      </div>
      ${area('Twitch ID ботов через пробел или запятую','bots',settings.bot_ids.join(', '),6400,false)}
      ${checked('Автозапуск включён','auto',settings.auto_enabled)}
      ${submit('Сохранить настройки')}`)) + table('Последние победители',
      ['Победитель','Награда','Трансляция','Время (UTC+5)'], wins.map((win) =>
        `<tr><td>${e(win.nickname || win.twitch_id)}</td><td>${e(win.title)}</td><td>${e(win.stream_id)}</td><td>${formatDate(win.won_at)}</td></tr>`));
}

async function capsulePanel() {
  const settings = await rpc('ana_admin_capsule');
  const date = new Date(Date.parse(settings.opens_at) + 5 * 60 * 60 * 1000).toISOString().slice(0,16);
  return card(`<h2>Приём посланий</h2><p>Сохранено писем: ${settings.count}. Содержание писем доступно только их авторам после открытия.</p>` +
    form('capsule', checked('Принимать послания','accepting',settings.accepting) +
      text('Дата и время открытия (UTC+5)','opens',date,
        'type="datetime-local" required min="2027-12-01T00:00" max="2027-12-31T23:59"') + submit('Сохранить настройки')));
}

const screens = { events: eventsPanel, viewers: viewersPanel, drop: dropPanel, codes: codesPanel, rewards: rewardsPanel, capsule: capsulePanel };

async function load() {
  if (!authorized) return;
  const selected = route();
  const id = ++loadId;
  nav.querySelectorAll('a').forEach((link) => {
    if (link.hash === '#' + selected) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  content.textContent = 'Загрузка…';
  try {
    const markup = await screens[selected]();
    if (id === loadId && authorized) content.innerHTML = markup;
  } catch (error) {
    if (id === loadId && authorized) content.textContent = error.message || 'Не удалось загрузить данные.';
  }
}

function eventArgs(actionName, id, values = new FormData()) {
  return {
    p_action: actionName, p_id: id || null, p_title: values.get('title'), p_summary: values.get('summary'),
    p_details: values.get('details'), p_status: values.get('status'), p_unlocked: values.has('unlocked'),
  };
}

async function submitForm(name, id, values) {
  const get = (key) => values.get(key);
  const int = (key) => Number(get(key));
  if (name === 'search') {
    filters[id] = { query: get('query'), offset: 0 };
    return '';
  }
  if (name === 'event') {
    await rpc('ana_admin_event', eventArgs(id ? 'update' : 'create', id, values));
  } else if (name === 'visit' || name === 'achievement') {
    await rpc('ana_admin_viewer_credit', { p_twitch_id: id, p_kind: name, p_value: get('value') });
  } else if (name === 'reward') {
    await rpc('ana_admin_reward_save', {
      p_id: id || null, p_title: get('title'), p_description: get('description'), p_rarity: get('rarity'),
      p_weight: int('weight'), p_max: get('max') === '' ? null : int('max'), p_enabled: values.has('enabled'),
    });
  } else if (name === 'promo' || name === 'manual') {
    const code = await rpc('ana_admin_issue', { p_twitch_id: id || get('twitch_id'), p_reward: get('reward'), p_manual: name === 'manual' });
    return name === 'promo' ? `Создан промокод ${code}.` : 'Награда выдана.';
  } else if (name === 'drop') {
    await rpc('ana_admin_drop_settings', {
      p_visits: int('visits'), p_messages: int('messages'), p_recent: int('recent'), p_limit: int('limit'),
      p_auto: values.has('auto'), p_from: int('from'), p_to: int('to'), p_bots: get('bots').split(/[\s,]+/).filter(Boolean),
    });
  } else if (name === 'capsule') {
    await rpc('ana_admin_capsule', { p_accepting: values.has('accepting'), p_opens_at: get('opens') + ':00+05:00' });
  }
  return 'Сохранено.';
}

async function runAction(name, id) {
  if (name === 'previous' || name === 'next') {
    filters[id].offset += name === 'next' ? 25 : -25;
    return '';
  }
  if (name === 'draw') {
    const result = await rpc('ana_admin_draw');
    return result.result === 'drawn'
      ? `Twitch ID победителя ${result.twitch_id}. Награда: ${result.title}.` : drawResults[result.result];
  }
  if (name === 'void' || name === 'fulfilled') {
    await rpc('ana_admin_code_status', { p_code: id, p_status: name });
  } else {
    await rpc('ana_admin_event', eventArgs(name,id));
  }
  return 'Сохранено.';
}

async function perform(work) {
  if (saving || !authorized) return;
  saving = true;
  content.setAttribute('aria-busy','true');
  feedback.textContent = '';
  try {
    const result = await work();
    if (!authorized) return;
    feedback.textContent = result;
    await load();
  } catch (error) {
    if (authorized) feedback.textContent = error.message || 'Не удалось сохранить изменения.';
  } finally {
    saving = false;
    content.removeAttribute('aria-busy');
  }
}

panel.addEventListener('submit', (event) => {
  const { form: name,id } = event.target.dataset;
  if (!name) return;
  event.preventDefault();
  const values = new FormData(event.target);
  perform(() => submitForm(name,id,values));
});

panel.addEventListener('click', (event) => {
  const control = event.target.closest('[data-action]');
  if (!control || saving || !authorized) return;
  const { action: name,id } = control.dataset;
  if (name === 'delete' && !confirm('Удалить ивент из публичного каталога?')) return;
  if (name === 'void' && !confirm('Аннулировать промокод и освободить резерв награды?')) return;
  perform(() => runAction(name,id));
});

function hidePanel(message, allowSignIn = false) {
  authorized = false;
  panel.hidden = true;
  content.replaceChildren();
  feedback.textContent = '';
  access.hidden = false;
  access.textContent = message;
  if (allowSignIn) {
    const button = document.createElement('button');
    button.className = 'button button-light';
    button.type = 'button';
    button.textContent = 'Войти через Twitch';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await signIn('admin');
      } catch {
        hidePanel('Не удалось начать вход. Попробуйте ещё раз.', true);
      }
    });
    access.append(' ',button);
  }
}

async function initialize() {
  if (isDemo) {
    hidePanel('Для входа в Admin Panel подключите Supabase.');
    return;
  }
  try {
    const profile = await getSessionProfile();
    await watchSignOut(() => hidePanel('Войдите через Twitch, чтобы проверить доступ.', true));
    if (!profile) hidePanel('Войдите через Twitch, чтобы проверить доступ.', true);
    else if (!await rpc('ana_is_admin')) hidePanel('Эта панель доступна только владельцу канала.');
    else {
      authorized = true;
      access.hidden = true;
      panel.hidden = false;
      await load();
    }
  } catch {
    hidePanel('Не удалось проверить доступ. Проверьте подключение Supabase или повторите вход.', true);
  }
}

window.addEventListener('hashchange', load);
initialize();
