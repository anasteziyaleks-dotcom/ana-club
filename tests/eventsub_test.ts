import { handleEventSub } from "../supabase/functions/twitch-eventsub/handler.ts";

const key = "not-a-live-webhook-secret";
const encoder = new TextEncoder();
const endpoint = "https://example.supabase.co/functions/v1/twitch-eventsub";
const subscription = {
  type: "channel.chat.message",
  version: "1",
  condition: { broadcaster_user_id: "101", user_id: "101" },
};
const event = {
  broadcaster_user_id: "101",
  chatter_user_id: "202",
  message_id: "message-01",
  message: { text: "Привет!" },
};

function assertEqual(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Expected ${expected}, got ${actual}`);
}

async function signedRequest(
  type: string,
  payload: Record<string, unknown>,
  options: { timestamp?: string; tamper?: boolean } = {},
) {
  const body = JSON.stringify(payload);
  const id = "webhook-test-message-id";
  const timestamp = options.timestamp ?? new Date().toISOString();
  const cryptoKey = await crypto.subtle.importKey(
    "raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(id + timestamp + body));
  const hex = Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request(endpoint, {
    method: "POST",
    headers: {
      "Twitch-Eventsub-Message-Id": id,
      "Twitch-Eventsub-Message-Timestamp": timestamp,
      "Twitch-Eventsub-Message-Type": type,
      "Twitch-Eventsub-Message-Signature": "sha256=" + hex,
    },
    body: options.tamper ? body + " " : body,
  });
}

Deno.test("EventSub challenge, signature, freshness, channel binding and service-role ingestion", async () => {
  const vars = {
    TWITCH_EVENTSUB_SECRET: key,
    TWITCH_BROADCASTER_ID: "101",
    TWITCH_CHAT_READER_ID: "101",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-key",
    SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
  };
  const originalEnv = Object.keys(vars).map((name) => [name, Deno.env.get(name)] as const);
  for (const [name, value] of Object.entries(vars)) Deno.env.set(name, value);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let expectedKey = "sb_secret_test";
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    assertEqual(request.url, "https://example.supabase.co/rest/v1/rpc/ana_ingest_twitch");
    assertEqual(request.headers.get("apikey"), expectedKey);
    assertEqual(request.headers.get("Authorization"), expectedKey === "test-service-key" ? "Bearer test-service-key" : null);
    const args = await request.json();
    assertEqual(args.p_event.message.text, "Привет!");
    assertEqual(args.p_id, "webhook-test-message-id");
    calls += 1;
    return new Response('"counted"', { headers: { "Content-Type": "application/json" } });
  };

  try {
    const challenge = await handleEventSub(await signedRequest("webhook_callback_verification", {
      subscription, challenge: "twitch-test-challenge",
    }));
    assertEqual(challenge.status, 200);
    assertEqual(await challenge.text(), "twitch-test-challenge");

    const payload = { subscription, event };
    const tampered = await handleEventSub(await signedRequest("notification", payload, { tamper: true }));
    assertEqual(tampered.status, 403);
    const late = await handleEventSub(await signedRequest("notification", payload, {
      timestamp: new Date(Date.now() - 601_000).toISOString(),
    }));
    assertEqual(late.status, 403);
    const wrongReader = await handleEventSub(await signedRequest("notification", {
      event, subscription: { ...subscription, condition: { broadcaster_user_id: "101", user_id: "999" } },
    }));
    assertEqual(wrongReader.status, 403);
    const wrongBroadcaster = await handleEventSub(await signedRequest("notification", {
      subscription, event: { ...event, broadcaster_user_id: "999" },
    }));
    assertEqual(wrongBroadcaster.status, 400);
    assertEqual(calls, 0);

    const valid = await handleEventSub(await signedRequest("notification", payload));
    assertEqual(valid.status, 204);
    assertEqual(calls, 1);
    Deno.env.delete("SUPABASE_SECRET_KEYS");
    expectedKey = "test-service-key";
    const legacy = await handleEventSub(await signedRequest("notification", payload));
    assertEqual(legacy.status, 204);
    assertEqual(calls, 2);

    globalThis.fetch = () => Promise.resolve(new Response('{"code":"08006","message":"Unavailable"}', { status: 503 }));
    const failed = await handleEventSub(await signedRequest("notification", payload));
    assertEqual(failed.status, 503);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of originalEnv) {
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    }
  }
});
