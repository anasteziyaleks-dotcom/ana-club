export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export const codeStatus = {
  available: 'Доступен', activated: 'Активирован', fulfilled: 'Выполнен', void: 'Аннулирован',
};

const dateFormat = new Intl.DateTimeFormat('ru', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Qyzylorda',
});
export const formatDate = (value) => value ? dateFormat.format(new Date(value)) : '—';
