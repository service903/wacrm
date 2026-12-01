import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildInboundPushPayload,
  getVapidConfig,
  parsePushSubscription,
} from "./web-push";
import { urlBase64ToUint8Array } from "./push-client";

const validSub = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
  keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
};

describe("parsePushSubscription", () => {
  it("accepts a browser PushSubscription JSON", () => {
    expect(parsePushSubscription(validSub)).toEqual({
      endpoint: validSub.endpoint,
      p256dh: validSub.keys.p256dh,
      auth: validSub.keys.auth,
    });
  });

  it("rejects non-https endpoints", () => {
    expect(parsePushSubscription({ ...validSub, endpoint: "http://10.0.0.1/x" })).toBeNull();
    expect(parsePushSubscription({ ...validSub, endpoint: "not a url" })).toBeNull();
  });

  it("rejects missing or oversized keys", () => {
    expect(parsePushSubscription({ endpoint: validSub.endpoint })).toBeNull();
    expect(
      parsePushSubscription({ ...validSub, keys: { ...validSub.keys, auth: "x".repeat(300) } }),
    ).toBeNull();
    expect(parsePushSubscription(null)).toBeNull();
    expect(parsePushSubscription("nope")).toBeNull();
  });
});

describe("buildInboundPushPayload", () => {
  it("uses the contact name and deep-links to the conversation", () => {
    const payload = buildInboundPushPayload(
      {
        id: "m1",
        conversation_id: "c 1",
        sender_type: "customer",
        content_type: "image",
        content_text: "my passport",
      },
      { name: "Anu", phone: "+919000000000" },
    );
    expect(payload).toEqual({
      title: "Anu",
      body: "📷 Photo · my passport",
      url: "/inbox?c=c%201",
      conversationId: "c 1",
    });
  });

  it("falls back to the phone number", () => {
    const payload = buildInboundPushPayload(
      { id: "m2", conversation_id: "c2", sender_type: "customer", content_type: "text", content_text: "hi" },
      { name: "", phone: "+919000000000" },
    );
    expect(payload.title).toBe("+91 90000 00000");
  });
});

describe("getVapidConfig", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is null until all keys are set", () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "pub");
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    vi.stubEnv("VAPID_SUBJECT", "https://crm.example.com");
    expect(getVapidConfig()).toBeNull();
    vi.stubEnv("VAPID_PRIVATE_KEY", "priv");
    expect(getVapidConfig()).toEqual({
      publicKey: "pub",
      privateKey: "priv",
      subject: "https://crm.example.com",
    });
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes URL-safe base64 without padding", () => {
    expect(Array.from(urlBase64ToUint8Array("-_8"))).toEqual([0xfb, 0xff]);
  });
});
