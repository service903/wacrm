/*
 * Legalright CRM service worker.
 *
 * Its only jobs are Web Push: show a notification when the server pushes
 * a new customer message, and open (or focus) the right conversation when
 * the notification is tapped. There is deliberately no fetch handler and
 * no offline cache — the CRM is live data, and a stale cached page would
 * do more harm than good.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function isViewingConversation(client, conversationId) {
  try {
    const url = new URL(client.url);
    return (
      url.pathname.replace(/\/+$/, "") === "/inbox" &&
      url.searchParams.get("c") === conversationId
    );
  } catch (_e) {
    return false;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_e) {
    data = { body: event.data ? event.data.text() : "" };
  }

  const title = data.title || "New message";
  const conversationId = data.conversationId || null;
  const url = data.url || "/inbox";

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      // The user already has this exact chat open and in front of them:
      // the thread itself is the notification. Browsers (Safari above
      // all) penalise a push that shows nothing, so still show one, but
      // silently, and close it straight away.
      const watching =
        conversationId &&
        windows.some(
          (c) => c.visibilityState === "visible" && isViewingConversation(c, conversationId),
        );

      // The red number on the app icon (installed app, where supported).
      if (!watching && typeof data.unread === "number" && self.navigator.setAppBadge) {
        await self.navigator.setAppBadge(data.unread).catch(() => {});
      }

      await self.registration.showNotification(title, {
        body: data.body || "",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        // One notification per conversation: a second message from the
        // same customer replaces the first instead of stacking.
        tag: conversationId || "legalright-crm",
        renotify: !watching,
        silent: Boolean(watching),
        data: { url },
      });

      if (watching) {
        const shown = await self.registration.getNotifications({
          tag: conversationId,
        });
        shown.forEach((n) => n.close());
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "/inbox",
    self.location.origin,
  ).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) {
            await client.navigate(target);
          }
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});
