import { config } from './config.js';
import { events } from './data.js';

export const isDemo = !config.supabaseUrl && !config.supabasePublishableKey;

let clientPromise;
function getClient() {
  if (!config.supabaseUrl || !config.supabasePublishableKey) {
    throw new Error('Заполните URL и публичный ключ Supabase.');
  }

  clientPromise ??= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm')
    .then(({ createClient }) => createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { flowType: 'pkce' },
    }))
    .catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  return clientPromise;
}

export async function listEvents() {
  if (isDemo) return events;

  const client = await getClient();
  const { data, error } = await client.from('season_events')
    .select('event_id, status, unlocked')
    .eq('season_id', 'december-2026');
  if (error) throw error;

  const states = new Map(data.map((event) => [event.event_id, event]));
  return events.map((event) => {
    const state = states.get(event.id);
    const locked = Boolean(event.locked && !state?.unlocked);
    return {
      ...event,
      locked,
      status: !locked && ['planned', 'live', 'done'].includes(state?.status) ? state.status : 'planned',
    };
  });
}

export async function getSessionProfile() {
  if (isDemo) return null;

  const client = await getClient();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session) return null;

  const metadata = data.session.user.user_metadata;
  const avatar = typeof metadata.avatar_url === 'string' && metadata.avatar_url.startsWith('https://')
    ? metadata.avatar_url : '';

  return { name: metadata.preferred_username || metadata.user_name || metadata.name || 'Зритель Twitch', avatar };
}

export async function signIn() {
  const client = await getClient();
  const redirectTo = new URL('./', window.location.href).href;
  const { error } = await client.auth.signInWithOAuth({ provider: 'twitch', options: { redirectTo } });
  if (error) throw error;
}

export async function signOut() {
  const client = await getClient();
  const { error } = await client.auth.signOut();
  if (error) throw error;
}
