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
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true },
    }))
    .catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  return clientPromise;
}

export async function rpc(name, argumentsByName) {
  const client = await getClient();
  const { data, error } = await client.rpc(name, argumentsByName);
  if (error) throw error;
  return data;
}

const eventIcons = new Set(events.map(({ icon }) => icon));

export async function listEvents() {
  if (isDemo) return events;

  const rows = await rpc('ana_events');
  return rows.map((event) => ({
    id: event.event_id,
    title: event.title,
    summary: event.summary,
    details: event.details,
    icon: eventIcons.has(event.icon) ? event.icon : 'sparkle',
    status: event.status,
    locked: !event.unlocked,
  }));
}

export async function getSessionProfile() {
  if (isDemo) return null;
  const client = await getClient();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  return data.session ? rpc('ana_register') : null;
}

export async function watchSignOut(callback) {
  const client = await getClient();
  client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') callback();
  });
}

export async function signIn(destination = 'profile') {
  const client = await getClient();
  const redirectTo = new URL('./', window.location.href).href;
  sessionStorage.setItem('ana-oauth-destination', destination);
  const { error } = await client.auth.signInWithOAuth({ provider: 'twitch', options: { redirectTo } });
  if (error) {
    sessionStorage.removeItem('ana-oauth-destination');
    throw error;
  }
}

export async function signOut() {
  const client = await getClient();
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
