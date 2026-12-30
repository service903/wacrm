"use client";

// The apps of the CRM: what each one is, who sees it, and the unread
// counts. Loaded once by the shell and shared by the top bar and the
// app home, because the count hooks each open one realtime channel.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bell,
  Bot,
  Building2,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  FileSignature,
  FolderKanban,
  FolderOpen,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  ListTodo,
  Mail,
  MailPlus,
  Megaphone,
  MessageSquare,
  Newspaper,
  Package,
  Radio,
  ReceiptText,
  Send,
  Settings,
  Star,
  Ticket,
  Users,
  Wallet,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useFeature } from "@/hooks/use-features";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import type { AppLayout } from "@/lib/apps/layout";
import { featureForPath } from "@/lib/features/features";
import { createClient } from "@/lib/supabase/client";

export interface AppItem {
  href: string;
  /** Key in the Sidebar messages. */
  labelKey: string;
  icon: LucideIcon;
  /** Tile colour on the app home. */
  color: string;
  /** Shown only when switched on for the account. */
  needs?: "tokens" | "school" | "projects";
}

const APPS: AppItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard, color: "bg-[#465363]" },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, color: "bg-[#46685a]" },
  { href: "/email", labelKey: "email", icon: Mail, color: "bg-[#3d5a75]" },
  { href: "/tasks", labelKey: "tasks", icon: ListTodo, color: "bg-[#35666b]" },
  { href: "/calendar", labelKey: "calendar", icon: CalendarDays, color: "bg-[#955f47]" },
  { href: "/contacts", labelKey: "contacts", icon: Users, color: "bg-[#59547a]" },
  { href: "/documents", labelKey: "documents", icon: FolderOpen, color: "bg-[#84693d]" },
  { href: "/notifications", labelKey: "notifications", icon: Bell, color: "bg-[#874c58]" },
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, color: "bg-[#59547a]" },
  { href: "/quotations", labelKey: "quotations", icon: FileSignature, color: "bg-[#3d5a75]" },
  { href: "/invoices", labelKey: "invoices", icon: ReceiptText, color: "bg-[#46685a]" },
  { href: "/expenses", labelKey: "expenses", icon: Wallet, color: "bg-[#874c58]" },
  { href: "/catalog", labelKey: "catalog", icon: Package, color: "bg-[#955f47]" },
  { href: "/projects", labelKey: "projects", icon: FolderKanban, color: "bg-[#35666b]", needs: "projects" },
  { href: "/compliance", labelKey: "compliance", icon: CalendarClock, color: "bg-[#78506e]" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio, color: "bg-[#35666b]" },
  { href: "/email-marketing", labelKey: "emailMarketing", icon: MailPlus, color: "bg-[#3d5a75]" },
  { href: "/campaigns", labelKey: "campaigns", icon: Send, color: "bg-[#874c58]" },
  { href: "/automations", labelKey: "automations", icon: Zap, color: "bg-[#84693d]" },
  { href: "/flows", labelKey: "flows", icon: Workflow, color: "bg-[#59547a]" },
  { href: "/forms", labelKey: "forms", icon: ClipboardList, color: "bg-[#78506e]" },
  { href: "/reviews", labelKey: "reviews", icon: Star, color: "bg-[#955f47]" },
  { href: "/ads", labelKey: "adLeads", icon: Megaphone, color: "bg-[#874c58]" },
  { href: "/tokens", labelKey: "tokens", icon: Ticket, color: "bg-[#35666b]", needs: "tokens" },
  { href: "/school", labelKey: "school", icon: GraduationCap, color: "bg-[#3d5a75]", needs: "school" },
  { href: "/news", labelKey: "news", icon: Newspaper, color: "bg-[#465363]" },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, color: "bg-[#59547a]" },
  { href: "/settings", labelKey: "settings", icon: Settings, color: "bg-[#465363]" },
];

interface AppNav {
  apps: AppItem[];
  unreadChats: number;
  unreadNotifications: number;
  /** This person's own arrangement; null for the standard one. */
  savedLayout: AppLayout | null;
  /** Saves the arrangement; false when it could not be saved. */
  saveLayout: (layout: AppLayout | null) => Promise<boolean>;
}

const AppNavContext = createContext<AppNav>({
  apps: [],
  unreadChats: 0,
  unreadNotifications: 0,
  savedLayout: null,
  saveLayout: async () => false,
});

export function useAppNav(): AppNav {
  return useContext(AppNavContext);
}

export function AppNavProvider({ children }: { children: ReactNode }) {
  const unreadChats = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();

  // The red number on the app icon follows the unread chats while the
  // app is open; public/sw.js sets it when the app is closed.
  useEffect(() => {
    if (!("setAppBadge" in navigator)) return;
    void (unreadChats > 0 ? navigator.setAppBadge(unreadChats) : navigator.clearAppBadge()).catch(() => {});
  }, [unreadChats]);
  // Features switched off for this customer's plan (migration 094).
  const hasFeature = useFeature();
  // Clinic tokens, school tools and projects show only for accounts
  // that switched them on (migrations 101, 102 and 107).
  const [on, setOn] = useState({ tokens: false, school: false, projects: false });
  // Platform operators (PLATFORM_ADMIN_EMAILS) also get "Customers".
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const { user } = useAuth();
  const userId = user?.id;
  const [savedLayout, setSavedLayout] = useState<AppLayout | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    createClient()
      .from("profiles")
      .select("app_layout")
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data }) => {
        const row = data as { app_layout?: AppLayout | null } | null;
        if (!cancelled) setSavedLayout(row?.app_layout ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const saveLayout = useCallback(
    async (layout: AppLayout | null) => {
      if (!userId) return false;
      const { error } = await createClient().from("profiles").update({ app_layout: layout }).eq("user_id", userId);
      if (error) return false;
      setSavedLayout(layout);
      return true;
    },
    [userId],
  );

  useEffect(() => {
    let cancelled = false;
    const db = createClient();
    const tables = { tokens: "clinic_queue_settings", school: "school_settings", projects: "project_settings" };
    for (const [key, table] of Object.entries(tables)) {
      db.from(table)
        .select("enabled")
        .maybeSingle()
        .then(({ data }) => {
          const enabled = (data as { enabled?: boolean } | null)?.enabled === true;
          if (!cancelled) setOn((prev) => ({ ...prev, [key]: enabled }));
        });
    }
    fetch("/api/platform/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { isPlatformAdmin: false }))
      .then((d) => {
        if (!cancelled) setIsPlatformAdmin(Boolean(d?.isPlatformAdmin));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<AppNav>(() => {
    const apps = APPS.filter((app) => {
      if (app.needs && !on[app.needs]) return false;
      const feature = featureForPath(app.href);
      return !feature || hasFeature(feature);
    });
    if (isPlatformAdmin) {
      apps.push({ href: "/platform", labelKey: "customers", icon: Building2, color: "bg-[#465363]" });
    }
    return { apps, unreadChats, unreadNotifications, savedLayout, saveLayout };
  }, [on, hasFeature, isPlatformAdmin, unreadChats, unreadNotifications, savedLayout, saveLayout]);

  return <AppNavContext.Provider value={value}>{children}</AppNavContext.Provider>;
}
