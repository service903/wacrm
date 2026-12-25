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
  Settings,
  Star,
  Ticket,
  Users,
  Workflow,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useFeature } from "@/hooks/use-features";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import type { AppGroup, AppLayout } from "@/lib/apps/layout";
import { featureForPath } from "@/lib/features/features";
import { createClient } from "@/lib/supabase/client";

export interface AppItem {
  href: string;
  /** Key in the Sidebar messages. */
  labelKey: string;
  icon: LucideIcon;
  group: AppGroup;
  /** Tile colour on the app home. */
  color: string;
  /** Shown only when switched on for the account. */
  needs?: "tokens" | "school" | "projects";
}

const APPS: AppItem[] = [
  { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard, group: "daily", color: "bg-slate-600" },
  { href: "/inbox", labelKey: "inbox", icon: MessageSquare, group: "daily", color: "bg-green-600" },
  { href: "/email", labelKey: "email", icon: Mail, group: "daily", color: "bg-blue-600" },
  { href: "/tasks", labelKey: "tasks", icon: ListTodo, group: "daily", color: "bg-teal-600" },
  { href: "/calendar", labelKey: "calendar", icon: CalendarDays, group: "daily", color: "bg-orange-600" },
  { href: "/contacts", labelKey: "contacts", icon: Users, group: "daily", color: "bg-violet-600" },
  { href: "/documents", labelKey: "documents", icon: FolderOpen, group: "daily", color: "bg-amber-600" },
  { href: "/notifications", labelKey: "notifications", icon: Bell, group: "daily", color: "bg-rose-600" },
  { href: "/pipelines", labelKey: "pipelines", icon: GitBranch, group: "sales", color: "bg-violet-600" },
  { href: "/quotations", labelKey: "quotations", icon: FileSignature, group: "sales", color: "bg-blue-600" },
  { href: "/invoices", labelKey: "invoices", icon: ReceiptText, group: "sales", color: "bg-green-600" },
  { href: "/catalog", labelKey: "catalog", icon: Package, group: "sales", color: "bg-orange-600" },
  { href: "/projects", labelKey: "projects", icon: FolderKanban, group: "sales", color: "bg-teal-600", needs: "projects" },
  { href: "/compliance", labelKey: "compliance", icon: CalendarClock, group: "sales", color: "bg-pink-600" },
  { href: "/broadcasts", labelKey: "broadcasts", icon: Radio, group: "marketing", color: "bg-teal-600" },
  { href: "/email-marketing", labelKey: "emailMarketing", icon: MailPlus, group: "marketing", color: "bg-blue-600" },
  { href: "/automations", labelKey: "automations", icon: Zap, group: "marketing", color: "bg-amber-600" },
  { href: "/flows", labelKey: "flows", icon: Workflow, group: "marketing", color: "bg-violet-600" },
  { href: "/forms", labelKey: "forms", icon: ClipboardList, group: "marketing", color: "bg-pink-600" },
  { href: "/reviews", labelKey: "reviews", icon: Star, group: "marketing", color: "bg-orange-600" },
  { href: "/ads", labelKey: "adLeads", icon: Megaphone, group: "marketing", color: "bg-rose-600" },
  { href: "/tokens", labelKey: "tokens", icon: Ticket, group: "more", color: "bg-teal-600", needs: "tokens" },
  { href: "/school", labelKey: "school", icon: GraduationCap, group: "more", color: "bg-blue-600", needs: "school" },
  { href: "/news", labelKey: "news", icon: Newspaper, group: "more", color: "bg-slate-600" },
  { href: "/agents", labelKey: "aiAgents", icon: Bot, group: "more", color: "bg-violet-600" },
  { href: "/settings", labelKey: "settings", icon: Settings, group: "more", color: "bg-slate-600" },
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
      apps.push({ href: "/platform", labelKey: "customers", icon: Building2, group: "more", color: "bg-slate-600" });
    }
    return { apps, unreadChats, unreadNotifications, savedLayout, saveLayout };
  }, [on, hasFeature, isPlatformAdmin, unreadChats, unreadNotifications, savedLayout, saveLayout]);

  return <AppNavContext.Provider value={value}>{children}</AppNavContext.Provider>;
}
