import { activities, demoProfile, events, statuses } from './data.js';
import { getSessionProfile, isDemo, listEvents, signIn, signOut } from './service.js';

const dialog = document.querySelector('#detail-dialog');
const dialogContent = document.querySelector('#dialog-content');
let seasonEvents = isDemo ? events : [];
let user = null;
let demoActive = false;
let giftOpen = false;
let capsuleDraft = '';
let ornament = '';
let prediction = '';
let previousPage;

const icon = (name) => `<i class="icon i-${name}" aria-hidden="true"></i>`;
const button = (action, label, style = 'outline') =>
  `<button type="button" class="button button-${style}" data-action="${action}">${label}</button>`;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function badge(event) {
  return event.locked
    ? '<span class="status status-locked">' + icon('lock-simple') + ' Закрыт</span>'
    : `<span class="status status-${event.status}"><span aria-hidden="true"></span>${statuses[event.status]}</span>`;
}

function renderEvents() {
  document.querySelector('#event-grid').innerHTML = seasonEvents.map((event) => `
    <button class="event-card glass${event.locked ? ' event-locked' : ''}" type="button" data-event="${event.id}">
      <span class="event-card-top"><span class="tile-icon">${icon(event.icon)}</span>${badge(event)}</span>
      <span class="event-title"${event.id === 'wordtron' ? '' : ' lang="en"'}>${event.title}</span>
      <span class="event-description">${event.summary}</span>
      <span class="card-arrow">${icon('arrow-up-right')}</span>
    </button>
  `).join('');

  const total = events.length;
  const done = seasonEvents.filter((event) => event.status === 'done').length;
  document.querySelector('#progress-count').innerHTML = `<strong>${done}</strong><span> / ${total}</span>`;
  const meter = document.querySelector('#progress-meter');
  meter.setAttribute('aria-valuenow', done);
  meter.setAttribute('aria-valuetext', `${done} из ${total} завершено`);
  meter.innerHTML = Array.from({ length: total }, (_, index) =>
    `<span class="${index < done ? 'filled' : ''}" aria-hidden="true"></span>`).join('');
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

function renderRewards() {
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
  const achievements = profile.achievements?.map((entry) => `<li>${escapeHtml(entry)}</li>`).join('');
  const capsuleStatus = demoActive
    ? (capsuleDraft ? 'Демо-черновик сохранён до закрытия страницы.' : 'Демо-черновик пока пуст.')
    : 'Хранилище капсулы ещё не подключено.';

  target.innerHTML = `<section class="glass profile-card">
      <span class="profile-avatar">${avatar}</span>
      <div><h2>${escapeHtml(profile.name)}</h2><p>${demoActive ? 'Демонстрационный профиль' : 'Профиль Twitch'}</p></div>
      ${button(demoActive ? 'demo-profile' : 'auth', demoActive ? 'Закрыть демо-профиль' : 'Выйти')}
    </section>
    <div class="profile-grid">
      <section class="glass content-card"><h2>${icon('broadcast')} Посещённые стримы</h2><p>${demoActive ? `<strong class="metric">${profile.visits}</strong>` : 'Данные о посещениях ещё не подключены.'}</p></section>
      <section class="glass content-card"><h2>${icon('trophy')} Достижения</h2>${achievements ? `<ul>${achievements}</ul>` : '<p>Данные о достижениях ещё не подключены.</p>'}</section>
      <section class="glass content-card"><h2>${icon('gift')} Полученные награды</h2><p>${demoActive ? 'Пока пусто.' : 'Хранилище наград ещё не подключено.'}</p><a class="text-link" href="#rewards">Перейти к наградам ${icon('arrow-up-right')}</a></section>
      <section class="glass content-card"><h2>${icon('ticket')} История промокодов</h2><p>${demoActive ? 'Промокодов пока нет.' : 'История промокодов ещё не подключена.'}</p></section>
      <section class="glass content-card capsule-card"><h2>${icon('hourglass')} Капсула времени</h2><p id="capsule-status">${capsuleStatus}</p>${button('capsule', 'Открыть Time Capsule')}</section>
    </div>`;
}

function showDialog(title, content, iconName) {
  dialogContent.innerHTML = `<span class="tile-icon dialog-icon">${icon(iconName)}</span>
    <h2 id="dialog-title">${title}</h2>${content}`;
  if (dialog.open) dialog.querySelector('.close-button').focus();
  else dialog.showModal();
}

function showCapsule() {
  const intro = '<p>Письмо себе или сообществу на декабрь 2027 года.</p>';
  if (!demoActive) {
    showDialog('Time Capsule', intro + (isDemo
      ? '<p>Письмо можно опробовать в демо-профиле. Черновик доступен до закрытия или перезагрузки страницы.</p>' + button('go-demo-profile', 'Открыть демо-профиль', 'light')
      : '<p>Приём писем начнётся после подключения серверного хранилища капсулы.</p>'), 'hourglass');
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
  previousPage = page;
}

async function handleAuth() {
  if (isDemo) {
    showDialog('Вход через Twitch', '<p>Сайт работает в демо-режиме. Вход станет доступен после подключения публичной конфигурации Supabase.</p>' +
      button('go-demo-profile', 'Посмотреть демо-профиль', 'light'), 'twitch-logo');
    return;
  }

  try {
    if (user) {
      await signOut();
      user = null;
      renderAccount();
      document.querySelector('.header-auth').focus();
    } else {
      await signIn();
    }
  } catch {
    showDialog('Вход через Twitch', '<p>Не удалось завершить запрос к Supabase. Попробуйте ещё раз.</p>', 'twitch-logo');
  }
}

function renderAccount() {
  document.querySelector('.header-auth span').textContent = user ? 'Выйти из Twitch' : 'Войти через Twitch';
  renderProfile();
  renderRewards();
}

document.addEventListener('click', (event) => {
  const control = event.target.closest('[data-event], [data-activity], [data-action]');
  if (!control) return;

  if (control.dataset.event) {
    const selected = seasonEvents.find((entry) => entry.id === control.dataset.event);
    const next = selected.locked ? ''
      : selected.id === 'time-capsule' ? button('capsule', 'Перейти к капсуле', 'light')
        : '<a class="button button-light" href="https://www.twitch.tv/anawakeup" target="_blank" rel="noopener">Канал на Twitch ' + icon('arrow-up-right') + '</a>';
    showDialog(selected.title, badge(selected) + `<p>${selected.details}</p>` + next, selected.icon);
  }

  if (control.dataset.activity) showActivity(control.dataset.activity);

  switch (control.dataset.action) {
    case 'auth':
      handleAuth();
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

dialog.addEventListener('submit', (event) => {
  if (event.target.id === 'capsule-form') {
    event.preventDefault();
    const message = event.target.elements.message;
    const entry = message.value.trim();
    if (!entry) {
      message.setCustomValidity('Напишите хотя бы несколько слов.');
      message.reportValidity();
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

if (!isDemo) {
  listEvents().then((result) => {
    seasonEvents = result;
    renderEvents();
  }).catch(() => {
    const message = document.querySelector('#events-error');
    message.textContent = 'Не удалось загрузить ивенты сезона. Проверьте подключение Supabase и обновите страницу.';
    message.hidden = false;
  });

  getSessionProfile().then((profile) => {
    user = profile;
    renderAccount();
  }).catch(() => {
    document.querySelector('.header-auth').title = 'Не удалось проверить сессию Supabase.';
  });
}
