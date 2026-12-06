const encoder = new TextEncoder();
const decoder = new TextDecoder();
const accepted = new Set(["stream.online", "stream.offline", "channel.chat.message"]);
const maxBytes = 64 * 1024;

async function readBody(request: Request): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }
  return body;
}

function serviceHeaders(): Headers | null {
  const keySet = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keySet) {
    try {
      const key = JSON.parse(keySet)?.default;
      if (typeof key === "string" && key) return new Headers({ apikey: key, "Content-Type": "application/json" });
    } catch {
      // A local installation can still use the legacy service role JWT.
    }
  }
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  return key ? new Headers({ apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" }) : null;
}

export async function handleEventSub(request: Request): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405 });

  const secret = Deno.env.get("TWITCH_EVENTSUB_SECRET");
  const channel = Deno.env.get("TWITCH_BROADCASTER_ID");
  const reader = Deno.env.get("TWITCH_CHAT_READER_ID");
  const url = Deno.env.get("SUPABASE_URL");
  const headers = serviceHeaders();
  if (!secret || !channel || !reader || !url || !headers) return new Response(null, { status: 503 });

  const id = request.headers.get("Twitch-Eventsub-Message-Id") ?? "";
  const timestamp = request.headers.get("Twitch-Eventsub-Message-Timestamp") ?? "";
  const type = request.headers.get("Twitch-Eventsub-Message-Type");
  const signature = request.headers.get("Twitch-Eventsub-Message-Signature") ?? "";
  const age = Math.abs(Date.now() - Date.parse(timestamp));
  if (!id || id.length > 200 || !Number.isFinite(age) || age > 600_000 || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return new Response(null, { status: 403 });
  }

  const body = await readBody(request);
  if (!body) return new Response(null, { status: 413 });
  const prefix = encoder.encode(id + timestamp);
  const signed = new Uint8Array(prefix.length + body.length);
  signed.set(prefix);
  signed.set(body, prefix.length);
  const hash = Uint8Array.from(signature.slice(7).match(/../g)!, (byte) => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("HMAC", key, hash, signed)) return new Response(null, { status: 403 });

  let payload;
  try {
    payload = JSON.parse(decoder.decode(body));
  } catch {
    return new Response(null, { status: 400 });
  }
  const subscription = payload?.subscription;
  const condition = subscription?.condition;
  if (!accepted.has(subscription?.type) || subscription?.version !== "1"
    || condition?.broadcaster_user_id !== channel
    || (subscription.type === "channel.chat.message" && condition.user_id !== reader)) {
    return new Response(null, { status: 403 });
  }

  if (type === "webhook_callback_verification" && typeof payload.challenge === "string") {
    return new Response(payload.challenge, { headers: { "Content-Type": "text/plain" } });
  }
  if (type === "revocation") {
    console.warn("Twitch revoked EventSub subscription", subscription.type, subscription.status);
    return new Response(null, { status: 204 });
  }
  if (type !== "notification" || payload.event?.broadcaster_user_id !== channel) {
    return new Response(null, { status: 400 });
  }

  try {
    const response = await fetch(new URL("/rest/v1/rpc/ana_ingest_twitch", url), {
      method: "POST",
      headers,
      body: JSON.stringify({
        p_id: id,
        p_type: subscription.type,
        p_sent_at: timestamp,
        p_event: payload.event,
      }),
    });
    await response.body?.cancel();
    if (response.ok) return new Response(null, { status: 204 });
    console.error("EventSub database request failed", response.status);
  } catch {
    console.error("EventSub database connection failed");
  }
  return new Response(null, { status: 503 });
}
