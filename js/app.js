import { activities, demoProfile, events, statuses } from './data.js';
import { getSessionProfile, isDemo, listEvents, rpc, signIn, signOut, watchSignOut } from './service.js';
import { renderStarfield } from './starfield.js';
import { codeStatus, escapeHtml, formatDate } from './text.js';

renderStarfield(document.querySelector('#page-stars'), 12, 7, 12677);
renderStarfield(document.querySelector('#hero-stars'), 9, 5, 86029);

const dialog = document.querySelector('#detail-dialog');
const dialogContent = document.querySelector('#dialog-content');
let seasonEvents = isDemo ? events : [];
let user = null;
let account = null;
let authPending = false;
let eventsPending = false;
let accountPending = null;
let accountError = false;
let demoActive = false;
let giftOpen = false;
let capsuleDraft = '';
let ornament = '';
let prediction = '';
let previousPage;

const icon = (name) => `<i class="icon i-${name}" aria-hidden="true"></i>`;
const button = (action, label, style = 'outline') =>
  `<button type="button" class="button button-${style}" data-action="${action}">${label}</button>`;

function badge(event) {
  return event.locked
    ? '<span class="status status-locked">' + icon('lock-simple') + ' Закрыт</span>'
    : `<span class="status status-${event.status}"><span aria-hidden="true"></span>${statuses[event.status]}</span>`;
}

function renderEvents() {
  document.querySelector('#event-grid').innerHTML = seasonEvents.map((event) => `
    <button class="event-card glass${event.locked ? ' event-locked' : ''}" type="button" data-event="${escapeHtml(event.id)}" data-status="${escapeHtml(event.status)}">
      <span class="event-card-top"><span class="tile-icon">${icon(event.icon)}</span>${badge(event)}</span>
      <span class="event-title"${/[А-Яа-яЁё]/.test(event.title) ? '' : ' lang="en"'}>${escapeHtml(event.title)}</span>
      <span class="event-description">${escapeHtml(event.summary)}</span>
      <span class="card-arrow">${icon('arrow-up-right')}</span>
    </button>
  `).join('');

  const total = seasonEvents.length;
  const done = seasonEvents.filter((event) => event.status === 'done').length;
  document.querySelector('#progress-count').innerHTML = `<strong>${done}</strong><span> / ${total}</span>`;
  const meter = document.querySelector('#progress-meter');
  meter.hidden = total === 0;
  meter.setAttribute('aria-valuemax', total);
  meter.setAttribute('aria-valuenow', done);
  meter.setAttribute('aria-valuetext', `${done} из ${total} завершено`);
  const segments = Math.min(total, 24);
  const filled = Math.floor(done * segments / (total || 1));
  meter.style.setProperty('--progress-segments', segments || 1);
  meter.innerHTML = Array.from({ length: segments }, (_, index) =>
    `<span class="${index < filled ? 'filled' : ''}" aria-hidden="true"></span>`).join('');
}

function renderActivities() {
  document.querySelector('#activity-grid').innerHTML = activities.map((activity) => {
    const content = `<span class="tile-icon">${icon(activity.icon)}</span>
      <span class="activity-copy"><strong>${activity.title}</strong><span>${activity.summary}</span></span>
      ${icon('arrow-up-right')}`;
    return activity.id === 'drop'
      ? `<a class="glass activity-card" href="#rewards">${content}</a>`
      : `<button class="glass activity-card" type="button" data-activity="${activity.id}">${content}</button>`;
  }).join('');
}

function renderPersonalRewards() {
  const gift = account?.gift;
  document.querySelector('#gift-open').hidden = !gift?.opened;
  document.querySelector('#gift-closed').hidden = Boolean(gift?.opened);
  document.querySelector('#gift-state').textContent = gift?.opened ? 'ПОДАРОК ОТКРЫТ' : 'ПОДАРОК ЗАКРЫТ';
  document.querySelector('#gift-description').textContent = gift?.opened
    ? `Ваша награда: ${gift.title}. Промокод доступен в профиле.`
    : gift ? 'Вам выпал Secret Drop. Откройте подарок, чтобы увидеть награду и личный промокод.'
      : 'Персональный подарок для активного зрителя. Победитель сможет открыть его здесь.';
  document.querySelector('#gift-actions').innerHTML = gift && !gift.opened
    ? button('open-gift', 'Открыть подарок', 'light') : '';
  const rewards = account?.codes.filter(({ status }) => ['activated', 'fulfilled'].includes(status)) ?? [];
  document.querySelector('#reward-list').innerHTML = user
    ? (accountError ? '<p>Не удалось обновить награды.</p>' + button('refresh-account', 'Повторить')
      : rewardTitles(rewards))
    : `<p>Войдите через Twitch, чтобы посмотреть личные награды.</p>${button('auth', 'Войти через Twitch')}`;
}

function rewardTitles(rows) {
  return rows.length ? `<ul>${rows.map((row) => `<li>${escapeHtml(row.title)} · ${codeStatus[row.status]}</li>`).join('')}</ul>`
    : '<p>Пока пусто.</p>';
}

function renderCodes() {
  if (!account?.codes.length) return '<p>Промокодов пока нет.</p>';
  return `<ul class="personal-codes">${account.codes.map((entry) => `
    <li><strong>${escapeHtml(entry.title)}</strong> · ${codeStatus[entry.status]}
      ${entry.source === 'manual' ? '' : `<code>${escapeHtml(entry.code)}</code>`}
      ${entry.status === 'available' ? `<button class="button button-outline" type="button"
        data-action="redeem" data-code="${escapeHtml(entry.code)}">Активировать</button>` : ''}
    </li>`).join('')}</ul>`;
}

function liveCapsuleStatus() {
  const capsule = account?.capsule;
  if (!capsule) return 'Статус капсулы обновляется.';
  if (capsule.message) return 'Ваше письмо доступно для чтения.';
  if (capsule.saved) return 'Ваше письмо сохранено.';
  return capsule.accepting ? 'Приём посланий открыт.' : 'Приём посланий закрыт.';
}

function renderRewards() {
  if (!isDemo) {
    renderPersonalRewards();
    return;
  }
  document.querySelector('#gift-open').hidden = !giftOpen;
  document.querySelector('#gift-closed').hidden = giftOpen;
  document.querySelector('#gift-state').textContent = giftOpen ? 'ОТКРЫТ · ДЕМО' : 'ПОДАРОК ЗАКРЫТ';
  document.querySelector('#gift-description').textContent = giftOpen
    ? 'Вы посмотрели открытое состояние подарка. Это демонстрация интерфейса. Награда и промокод не выдавались.'
    : 'Персональный подарок для активного зрителя. После запуска Secret Drop подарок сможет открыть участник, выбранный на стриме.';
  document.querySelector('#gift-actions').innerHTML = isDemo
    ? button('toggle-gift', giftOpen ? 'Закрыть демо-подарок' : 'Посмотреть открытый подарок', 'light')
    : '';
  document.querySelector('#reward-list').innerHTML = user || demoActive
    ? `<p>${isDemo ? 'У демо-профиля пока нет наград.' : 'Хранилище наград ещё не подключено.'}</p>`
    : `<p>Войдите через Twitch, чтобы посмотреть личные награды.</p>${button('auth', 'Войти через Twitch')}`;
}

function renderProfile() {
  const profile = demoActive ? demoProfile : user;
  const target = document.querySelector('#profile-content');
  if (!profile) {
    target.innerHTML = `<section class="glass profile-card">
      <span class="profile-avatar">${icon('user-circle')}</span>
      <div><h2>Войдите в ANA CLUB</h2><p>В профиле будут посещённые стримы, достижения, награды, история промокодов и статус капсулы времени.</p>
      <div class="actions">${button('auth', icon('twitch-logo') + ' Войти через Twitch', 'light')}
      ${isDemo ? button('demo-profile', 'Посмотреть демо-профиль') : ''}</div></div>
      </section>`;
    return;
  }

  const avatar = profile.avatar
    ? `<img src="${escapeHtml(profile.avatar)}" alt="" width="60" height="60" referrerpolicy="no-referrer">`
    : icon('user-circle');
  const achievements = (demoActive ? profile.achievements : account?.achievements)?.map((entry) => `<li>${escapeHtml(entry)}</li>`).join('');
  const capsuleStatus = demoActive
    ? (capsuleDraft ? 'Демо-черновик сохранён до закрытия страницы.' : 'Демо-черновик пока пуст.')
    : liveCapsuleStatus();

  target.innerHTML = `<section class="glass profile-card">
      <span class="profile-avatar">${avatar}</span>
      <div><h2>${escapeHtml(profile.name)}</h2><p>${demoActive ? 'Демонстрационный профиль' : `Twitch ID: ${escapeHtml(profile.twitch_id)}`}</p>
        ${profile.admin ? '<a class="text-link" href="./admin.html">Admin Panel</a>' : ''}</div>
      ${button(demoActive ? 'demo-profile' : 'auth', demoActive ? 'Закрыть демо-профиль' : 'Выйти')}
    </section>
    ${accountError ? `<p class="notice">Не удалось обновить личные данные. ${button('refresh-account', 'Повторить')}</p>` : ''}
    <div class="profile-grid">
      <section class="glass content-card"><h2>${icon('broadcast')} Посещённые стримы</h2><p>${demoActive || account ? `<strong class="metric">${demoActive ? profile.visits : account.visits}</strong>` : 'Загрузка…'}</p></section>
      <section class="glass content-card"><h2>${icon('trophy')} Достижения</h2>${achievements ? `<ul>${achievements}</ul>` : '<p>Пока пусто.</p>'}</section>
      <section class="glass content-card"><h2>${icon('gift')} Полученные награды</h2>${rewardTitles(account?.codes.filter(({ status }) => ['activated', 'fulfilled'].includes(status)) ?? [])}<a class="text-link" href="#rewards">${account?.gift && !account.gift.opened ? 'Открыть полученный Secret Drop' : 'Перейти к наградам'} ${icon('arrow-up-right')}</a></section>
      <section class="glass content-card"><h2>${icon('ticket')} История промокодов</h2>${renderCodes()}</section>
      <section class="glass content-card capsule-card"><h2>${icon('hourglass')} Капсула времени</h2><p id="capsule-status">${capsuleStatus}</p>${button('capsule', 'Открыть Time Capsule')}</section>
    </div>`;
}

function showDialog(title, content, iconName) {
  dialogContent.innerHTML = `<span class="tile-icon dialog-icon">${icon(iconName)}</span>
    <h2 id="dialog-title">${escapeHtml(title)}</h2>${content}`;
  if (dialog.open) dialog.querySelector('.close-button').focus();
  else dialog.showModal();
}

function showCapsule() {
  const intro = '<p>Письмо себе или сообществу на декабрь 2027 года.</p>';
  if (!isDemo) {
    if (!user) {
      showDialog('Time Capsule', intro + '<p>Войдите через Twitch, чтобы оставить письмо.</p>' + button('auth', 'Войти через Twitch', 'light'), 'hourglass');
      return;
    }
    const capsule = account?.capsule;
    const opening = capsule ? `<p>Открытие: ${formatDate(capsule.opens_at)} (UTC+5).</p>` : '';
    const letter = capsule?.message ? `<p class="capsule-letter">${escapeHtml(capsule.message)}</p>` : '';
    const form = capsule?.accepting ? `<form id="capsule-form">
      <label for="capsule-message">${capsule.saved ? 'Заменить письмо' : 'Ваше письмо'}</label>
      <textarea id="capsule-message" name="message" maxlength="1000" rows="5" required></textarea>
      <p class="fine-print">Письмо доступно только вам после открытия капсулы.</p>
      <button class="button button-light" type="submit">Сохранить письмо</button>
      <p id="capsule-result" class="inline-result" role="status"></p>
    </form>` : '';
    showDialog('Time Capsule', intro + opening + `<p>${liveCapsuleStatus()}</p>` + letter + form, 'hourglass');
    return;
  }
  if (!demoActive) {
    showDialog('Time Capsule', intro + '<p>Письмо можно опробовать в демо-профиле. Черновик доступен до закрытия или перезагрузки страницы.</p>' + button('go-demo-profile', 'Открыть демо-профиль', 'light'), 'hourglass');
    return;
  }

  showDialog('Time Capsule', intro + `
    <form id="capsule-form">
      <label for="capsule-message">Демо-письмо</label>
      <textarea id="capsule-message" name="message" maxlength="1000" rows="5" required>${escapeHtml(capsuleDraft)}</textarea>
      <p class="fine-print">Черновик доступен в этой вкладке до перезагрузки страницы. Письмо никуда не отправляется.</p>
      <button class="button button-light" type="submit">Сохранить демо-черновик</button>
      <p id="capsule-result" class="inline-result" role="status"></p>
    </form>`, 'hourglass');
}

function showActivity(id) {
  if (id === 'ornament') {
    const choices = ['Звезда', 'Серебряный шар', 'Снежинка'];
    const selection = isDemo ? `<form id="ornament-form">
      <label for="ornament-choice">Вид украшения</label>
      <select id="ornament-choice" name="ornament" required>
        <option value="">Выберите украшение</option>
        ${choices.map((choice) => `<option${ornament === choice ? ' selected' : ''}>${choice}</option>`).join('')}
      </select>
      <button class="button button-light" type="submit">Запомнить демо-выбор</button>
      <p id="ornament-result" class="inline-result" role="status">${ornament ? `Демо-выбор: ${ornament}.` : ''}</p>
    </form>` : '<p>Выбор украшения откроется после подключения подтверждения подписок и донатов.</p>';
    showDialog('Именные украшения', '<p>За донат или подписку зритель выбирает именное украшение для ёлки сообщества.</p>' + selection, 'tree-evergreen');
  }

  if (id === 'prediction') {
    showDialog('Предсказания на 2027', '<p>Бесплатное предсказание для зрителей клуба.</p>' + (isDemo
      ? `<p class="inline-result" id="prediction-result" role="status">${prediction}</p>${button('prediction', 'Показать демо-предсказание', 'light')}`
      : '<p>Предсказания появятся после запуска активности.</p>'), 'sparkle');
  }

  if (id === 'roulette') {
    showDialog('Challenge Roulette', '<p>Когда зрители достигнут общей донат-цели, Аня запустит рулетку. Выпавшее задание она выполнит на стриме.</p><p>Статус: ожидает запуска.</p>', 'arrows-clockwise');
  }
}

function updateRoute() {
  const route = location.hash.slice(1);
  const page = route === 'main' && previousPage
    ? previousPage
    : ['events', 'rewards', 'profile'].includes(route) ? route : 'events';
  document.querySelectorAll('[data-page]').forEach((section) => {
    section.hidden = section.dataset.page !== page;
  });
  document.querySelectorAll('[data-route]').forEach((link) => {
    if (link.dataset.route === page) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (route === 'event-list') document.querySelector('#event-list').scrollIntoView();
  else if (previousPage !== page || route === 'events') window.scrollTo(0, 0);
  if (previousPage && previousPage !== page) {
    const heading = document.querySelector(`[data-page="${page}"] h1`);
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  if (previousPage !== page && user && page !== 'events') refreshAccount();
  previousPage = page;
}

async function handleAuth() {
  if (isDemo) {
    showDialog('Вход через Twitch', '<p>Сайт работает в демо-режиме. Вход станет доступен после подключения публичной конфигурации Supabase.</p>' +
      button('go-demo-profile', 'Посмотреть демо-профиль', 'light'), 'twitch-logo');
    return;
  }

  if (authPending) return;
  authPending = true;
  try {
    if (user) {
      await signOut();
      clearAccount();
      document.querySelector('.header-auth').focus();
    } else {
      await signIn();
    }
  } catch {
    showDialog('Вход через Twitch', '<p>Не удалось завершить запрос к Supabase. Попробуйте ещё раз.</p>', 'twitch-logo');
  } finally {
    authPending = false;
  }
}

function renderAccount() {
  document.querySelector('.header-auth span').textContent = user ? 'Выйти из ANA CLUB' : 'Войти через Twitch';
  renderProfile();
  renderRewards();
}

document.addEventListener('click', (event) => {
  const control = event.target.closest('[data-event], [data-activity], [data-action]');
  if (!control) return;

  if (control.dataset.event) {
    const selected = seasonEvents.find((entry) => entry.id === control.dataset.event);
    if (!selected) return;
    const next = selected.locked ? ''
      : selected.id === 'time-capsule' ? button('capsule', 'Перейти к капсуле', 'light')
        : '<a class="button button-light" href="https://www.twitch.tv/anawakeup" target="_blank" rel="noopener">Канал на Twitch ' + icon('arrow-up-right') + '</a>';
    showDialog(selected.title, badge(selected) + `<p>${escapeHtml(selected.details)}</p>` + next, selected.icon);
  }

  if (control.dataset.activity) showActivity(control.dataset.activity);

  switch (control.dataset.action) {
    case 'auth':
      handleAuth();
      break;
    case 'open-gift':
      changeAccount(control, 'ana_open_gift', undefined, 'Подарок открыт.', '#gift-title');
      break;
    case 'redeem':
      changeAccount(control, 'ana_redeem', { p_code: control.dataset.code }, 'Промокод активирован.', '#profile-title');
      break;
    case 'refresh-account':
      refreshAccount();
      break;
    case 'toggle-gift':
      giftOpen = !giftOpen;
      renderRewards();
      document.querySelector('[data-action="toggle-gift"]').focus();
      break;
    case 'demo-profile':
    case 'go-demo-profile':
      demoActive = control.dataset.action === 'go-demo-profile' || !demoActive;
      if (dialog.open) dialog.close();
      renderAccount();
      location.hash = 'profile';
      document.querySelector('#profile-title').tabIndex = -1;
      if (!document.querySelector('[data-page="profile"]').hidden) document.querySelector('#profile-title').focus();
      break;
    case 'capsule':
      showCapsule();
      break;
    case 'prediction':
      prediction ||= 'В 2027 году случайная рекомендация из чата приведёт вас к новому любимому занятию.';
      document.querySelector('#prediction-result').textContent = prediction;
      break;
  }
});

dialog.addEventListener('submit', async (event) => {
  if (event.target.id === 'capsule-form') {
    event.preventDefault();
    const message = event.target.elements.message;
    const entry = message.value.trim();
    if (!entry) {
      message.setCustomValidity('Напишите хотя бы несколько слов.');
      message.reportValidity();
      return;
    }
    if (!isDemo) {
      const form = event.target;
      const submit = form.querySelector('[type="submit"]');
      const result = form.querySelector('#capsule-result');
      submit.disabled = true;
      try {
        const capsule = await rpc('ana_save_capsule', { p_message: entry });
        if (!user || !form.isConnected) return;
        if (account) account.capsule = capsule;
        document.querySelector('#capsule-status').textContent = liveCapsuleStatus();
        form.reset();
        result.textContent = 'Письмо сохранено.';
      } catch (error) {
        result.textContent = error.message || 'Не удалось сохранить письмо.';
      } finally {
        submit.disabled = false;
      }
      return;
    }
    capsuleDraft = entry;
    document.querySelector('#capsule-result').textContent = 'Демо-черновик сохранён в этой вкладке.';
    document.querySelector('#capsule-status').textContent = 'Демо-черновик сохранён до закрытия страницы.';
  }

  if (event.target.id === 'ornament-form') {
    event.preventDefault();
    ornament = event.target.elements.ornament.value;
    document.querySelector('#ornament-result').textContent = `Демо-выбор: ${ornament}.`;
  }
});

dialog.addEventListener('input', (event) => {
  if (event.target.id === 'capsule-message') event.target.setCustomValidity('');
});

window.addEventListener('hashchange', updateRoute);
document.querySelectorAll('[data-demo]').forEach((item) => { item.hidden = !isDemo; });
renderEvents();
renderActivities();
renderAccount();
updateRoute();

function clearAccount() {
  user = null;
  account = null;
  accountError = false;
  if (dialog.open) dialog.close();
  document.querySelector('#personal-feedback').textContent = '';
  renderAccount();
}

async function refreshEvents() {
  if (eventsPending) return;
  eventsPending = true;
  const message = document.querySelector('#events-error');
  try {
    const result = await listEvents();
    if (JSON.stringify(result) !== JSON.stringify(seasonEvents)) {
      const active = document.activeElement?.dataset.event;
      seasonEvents = result;
      renderEvents();
      if (active) document.querySelector(`[data-event="${CSS.escape(active)}"]`)?.focus({ preventScroll: true });
    }
    message.hidden = true;
  } catch {
    message.textContent = 'Не удалось обновить ивенты сезона. Попробуйте перезагрузить страницу.';
    message.hidden = false;
  } finally {
    eventsPending = false;
  }
}

function refreshAccount() {
  if (!user) return Promise.resolve();
  if (accountPending) return accountPending;
  const activeUser = user;
  accountPending = (async () => {
    try {
      const result = await rpc('ana_account');
      if (user !== activeUser) return;
      const changed = accountError || JSON.stringify(account) !== JSON.stringify(result);
      account = result;
      accountError = false;
      if (changed) renderAccount();
    } catch {
      if (user !== activeUser) return;
      accountError = true;
      renderAccount();
    } finally {
      accountPending = null;
    }
  })();
  return accountPending;
}

async function changeAccount(control, name, args, success, heading) {
  control.disabled = true;
  const message = document.querySelector('#personal-feedback');
  message.textContent = '';
  try {
    await rpc(name, args);
    if (accountPending) await accountPending;
    await refreshAccount();
    message.textContent = success;
    const target = document.querySelector(heading);
    if (target && !target.closest('[hidden]')) {
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
  } catch (error) {
    message.textContent = error.message || 'Не удалось сохранить изменения.';
  } finally {
    control.disabled = false;
  }
}

async function initializeSession() {
  authPending = true;
  try {
    user = await getSessionProfile();
    await watchSignOut(clearAccount);
    const destination = sessionStorage.getItem('ana-oauth-destination');
    sessionStorage.removeItem('ana-oauth-destination');
    if (user && destination === 'admin' && user.admin) {
      location.replace('./admin.html');
      return;
    }
    if (user && destination) location.hash = 'profile';
    renderAccount();
    await refreshAccount();
    const callbackError = new URLSearchParams(location.search).has('error') ||
      new URLSearchParams(location.hash.slice(1)).has('error');
    if (!user && callbackError) throw new Error('OAuth callback');
  } catch {
    document.querySelector('#personal-feedback').textContent =
      'Не удалось подключить вход через Twitch. Проверьте настройки Supabase или попробуйте войти снова.';
  } finally {
    authPending = false;
  }
}

if (!isDemo) {
  refreshEvents();
  initializeSession();
  setInterval(() => {
    if (document.hidden) return;
    refreshEvents();
    if (previousPage !== 'events' && !dialog.open) refreshAccount();
  }, 30_000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshEvents();
    if (previousPage !== 'events') refreshAccount();
  });
}
