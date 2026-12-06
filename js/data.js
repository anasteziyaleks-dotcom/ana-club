export const events = [
  { id: 'christmas-tree', title: 'Christmas Tree', icon: 'tree-evergreen', status: 'done', summary: 'Украшаем ёлку вместе.', details: 'На стриме собираем ёлку сообщества. За донат или подписку можно выбрать именное украшение, которое появится на общей ёлке.' },
  { id: 'mystery-bag', title: 'Mystery Bag', icon: 'bag', status: 'done', summary: 'Что спрятано в мешке?', details: 'Аня даёт подсказки о спрятанных предметах. Предлагайте версии в чате, пока кто-нибудь не назовёт предмет.' },
  { id: 'wordtron', title: 'Словотрон', icon: 'text-aa', status: 'live', summary: 'Чемпионат по угадыванию слов.', details: 'Угадываем слова по подсказкам в чате Twitch. Во время стрима Аня объявит правила раундов и подведёт итоги чемпионата.' },
  { id: 'horror-night', title: 'Christmas Horror Night', icon: 'ghost', status: 'planned', summary: 'Новогодний хоррор на стриме.', details: 'Выключаем свет и вместе проходим новогодний хоррор. Реагируем на сюжет и обсуждаем самые страшные моменты в чате.' },
  { id: 'guess-game', title: 'Guess the Game', icon: 'game-controller', status: 'planned', summary: 'Угадываем видеоигры по деталям.', details: 'Узнайте видеоигру по фрагменту экрана, звуку или подсказке. Ответы принимаются в чате во время раунда.' },
  { id: 'game-auction', title: 'Game Auction', icon: 'gavel', status: 'planned', summary: 'Выбираем игру для стрима.', details: 'На игроаукционе сообщество предложит игры, а Аня объяснит порядок выбора на стриме.' },
  { id: 'movie-night', title: 'Christmas Movie Night', icon: 'film-slate', status: 'planned', summary: 'Смотрим фильм синхронно.', details: 'Запускаем фильм одновременно по сигналу Ани и обсуждаем любимые сцены в чате.' },
  { id: 'community-night', title: 'Community Game Night', icon: 'users-three', status: 'planned', summary: 'Вечер игр со зрителями.', details: 'Играем со зрителями канала. Аня объяснит, как присоединиться к лобби и когда начинается следующий раунд.' },
  { id: 'chat-vs-ana', title: 'Chat vs Ana', icon: 'sword', status: 'planned', summary: 'Аня против чата.', details: 'Чат и Аня соревнуются в серии испытаний. Формат и правила подсчёта результатов будут объявлены перед началом.' },
  { id: 'time-capsule', title: 'Time Capsule', icon: 'hourglass', status: 'planned', summary: 'Письмо себе в декабрь 2027.', details: 'Оставьте письмо себе или сообществу. Капсулу откроют в декабре 2027 года.' },
  { id: 'pizza-party', title: 'Pizza Party', icon: 'pizza', status: 'planned', summary: 'Готовим пиццу по указаниям чата.', details: 'Чат предлагает ингредиенты и решает, что добавить, а Аня готовит пиццу в прямом эфире.' },
  { id: 'december-finale', title: 'December Finale', icon: 'sparkle', status: 'planned', locked: true, summary: 'Закрываем сезон вместе.', details: 'Вспомним любимые моменты, подведём итоги и попрощаемся с декабрьским сезоном. Финал откроет администратор.' },
];

export const statuses = { planned: 'Запланирован', live: 'В процессе', done: 'Завершён' };

export const activities = [
  { id: 'ornament', title: 'Именные украшения', icon: 'tree-evergreen', summary: 'Выберите украшение для общей ёлки.' },
  { id: 'prediction', title: 'Предсказания на 2027', icon: 'sparkle', summary: 'Бесплатное предсказание для каждого.' },
  { id: 'roulette', title: 'Challenge Roulette', icon: 'arrows-clockwise', summary: 'Задания при общей донат-цели.' },
  { id: 'drop', title: 'Secret Drop', icon: 'gift', summary: 'Персональные подарки активным зрителям.' },
];

export const demoProfile = {
  name: 'viewer_demo',
  avatar: '',
  visits: 3,
  achievements: ['Первый стрим сезона', 'Участник Mystery Bag'],
};
