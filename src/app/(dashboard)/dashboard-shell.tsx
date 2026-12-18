"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { AccountAccessGate } from "@/components/layout/account-access-gate";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";
import { CallManager } from "@/components/calls/call-manager";
import { QuickChatProvider } from "@/components/quick-chat/quick-chat";
import { DeliveryDialog } from "@/components/documents/delivery-dialog";
import { ConfirmSendDialog } from "@/components/send-preview/confirm-send-dialog";
import { AiDraftAlerts } from "@/components/inbox/ai-draft-alerts";

// Auth-gated dashboard shell. Extracted from the layout so the layout
// itself can stay a server component and export metadata (noindex) -
// client components can't export Next's metadata object.

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations("DashboardShell");

  // Sidebar drawer state - only used on mobile. On lg+ the sidebar is
  // always visible and this stays at `false` (ignored by the component).
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  // The shell is exactly one window tall and scrolls inside <main>, so the
  // page itself must never scroll. If something nudges it (a focused
  // element below the fold, browser zoom in an installed app window), the
  // whole app slid up and left a blank band at the bottom. Snap it back.
  useEffect(() => {
    const reset = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    };
    reset();
    window.addEventListener("scroll", reset, { passive: true });
    window.addEventListener("resize", reset);
    return () => {
      window.removeEventListener("scroll", reset);
      window.removeEventListener("resize", reset);
    };
  }, []);

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    // Quick chat: the WhatsApp side panel any page can open (Contacts,
    // Pipelines, Invoices, Quotations, Ad leads).
    <QuickChatProvider>
    <div className="app-shell flex h-dvh overflow-hidden bg-background">
      {/* Reports this tab's online/away presence once we know a user is
          signed in. Headless - renders nothing. */}
      <PresenceHeartbeat />
      {/* Desktop alerts for new customer messages (opt-in via Settings >
          Your profile). Headless - renders nothing. */}
      <BrowserNotificationsListener />
      {/* WhatsApp voice calls: rings for customer calls, runs active calls. */}
      <CallManager />
      {/* After sending a document: WhatsApp and email results. */}
      <DeliveryDialog />
      <ConfirmSendDialog />
      <AiDraftAlerts />
      <Sidebar open={sidebarOpen} onClose={closeSidebar} />
      <div className="flex flex-1 flex-col overflow-hidden">
        <Header onOpenSidebar={() => setSidebarOpen(true)} />
        {/* Thinner horizontal padding on mobile so cards have room to breathe. */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Above every page: writes are being rejected and here's why.
              Renders nothing unless the account/role failed to resolve. */}
          <AccountAccessAlert />
          {/* Paused / expired account > explanation instead of the page;
              access ending soon > reminder banner (migration 064). */}
          <AccountAccessGate>{children}</AccountAccessGate>
        </main>
      </div>
    </div>
    </QuickChatProvider>
  );
}

export function DashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
