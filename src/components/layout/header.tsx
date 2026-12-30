"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { LayoutGrid, LogOut, Settings as SettingsIcon, User } from "lucide-react";
import { useAppNav } from "@/components/layout/app-nav";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { cn } from "@/lib/utils";

const pageTitles: Record<string, string> = {
  "/apps": "apps",
  "/documents": "documents",
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/email-marketing": "emailMarketing",
  "/email": "email",
  "/tasks": "tasks",
  "/calendar": "calendar",
  "/compliance": "compliance",
  "/tokens": "tokens",
  "/school": "school",
  "/projects": "projects",
  "/news": "news",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/reviews": "reviews",
  "/pipelines": "pipelines",
  "/broadcasts": "broadcasts",
  "/campaigns": "campaigns",
  "/automations": "automations",
  "/flows": "flows",
  "/forms": "forms",
  "/catalog": "catalog",
  "/invoices": "invoices",
  "/quotations": "quotations",
  "/expenses": "expenses",
  "/ads": "adLeads",
  "/agents": "aiAgents",
  "/platform": "platform",
  "/settings": "settings",
};

/**
 * List pages that already show their own large heading. On desktop the
 * header leaves the title out there, so the name isn't shown twice; on
 * phones the header keeps it (the page heading may be scrolled away).
 */
const PAGES_WITH_OWN_HEADING = new Set([
  "/ads",
  "/agents",
  "/documents",
  "/automations",
  "/broadcasts",
  "/campaigns",
  "/contacts",
  "/reviews",
  "/flows",
  "/forms",
  "/catalog",
  "/invoices",
  "/quotations",
  "/expenses",
  "/notifications",
  "/tasks",
  "/email-marketing",
  "/calendar",
  "/compliance",
  "/tokens",
  "/school",
  "/projects",
  "/news",
  "/platform",
  "/settings",
]);

const ROLE_KEY = { owner: "roleOwner", admin: "roleAdmin", agent: "roleAgent", viewer: "roleViewer" } as const;

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

/** Kept one click away, when the account has them. */
const SHORTCUTS = ["/inbox", "/tasks", "/notifications"];

import { useTranslations } from "next-intl";

export function Header() {
  const t = useTranslations("Header");
  const tNav = useTranslations("Sidebar");
  const tApps = useTranslations("Apps");
  const { apps, unreadChats, unreadNotifications } = useAppNav();
  const shortcuts = apps.filter((app) => SHORTCUTS.includes(app.href));
  const pathname = usePathname();
  const { profile, account, accountRole, signOut } = useAuth();
  const titleKey = getPageTitleKey(pathname);
  // Phones have no room for the logo beside a page title, so the home
  // screen shows the logo in its place.
  const home = pathname.replace(/\/+$/, "") === "/apps";

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="app-sidebar flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-2 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <Link
          href="/apps"
          aria-label={tApps("open")}
          title={tApps("open")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-foreground transition-colors hover:bg-muted"
        >
          <LayoutGrid className="h-6 w-6" />
        </Link>
        <Link href="/apps" className={cn("min-w-0 items-center gap-2 md:flex md:shrink-0", home ? "flex" : "hidden")}>
          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#033249]">
            <img src="/chatzi-icon.png" alt="" className="h-full w-full object-cover" />
          </span>
          <span className="flex min-w-0 flex-col whitespace-nowrap leading-none">
            <span className="font-brand text-[16px] font-black tracking-tight text-foreground">{tNav("title")}</span>
            <span className="mt-0.5 text-xs text-muted-foreground">by Legalright</span>
          </span>
        </Link>
        <h1
          className={cn(
            "truncate text-base font-semibold text-foreground sm:text-lg md:border-l md:border-border md:pl-3",
            PAGES_WITH_OWN_HEADING.has(pathname.replace(/\/+$/, "")) && "lg:hidden",
            home && "sr-only md:not-sr-only",
          )}
        >
          {t(titleKey as string)}
        </h1>
      </div>

      <div className="flex shrink-0 items-center gap-0 sm:gap-2">
        {shortcuts.map((app) => {
          const count = app.href === "/inbox" ? unreadChats : app.href === "/notifications" ? unreadNotifications : 0;
          const active = pathname === app.href || pathname.startsWith(`${app.href}/`);
          return (
            <Link
              key={app.href}
              href={app.href}
              aria-label={count > 0 ? `${tNav(app.labelKey)} (${count})` : tNav(app.labelKey)}
              title={tNav(app.labelKey)}
              className={cn(
                "relative flex h-10 w-9 items-center sm:w-10 justify-center rounded-md transition-colors hover:bg-muted hover:text-foreground",
                active ? "bg-muted text-foreground" : "text-muted-foreground",
              )}
            >
              <app.icon className="h-5 w-5" />
              {count > 0 && (
                <span className="absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                  {count > 9 ? "9+" : count}
                </span>
              )}
            </Link>
          );
        })}
        <ModeToggle />

        <DropdownMenu>
        <DropdownMenuTrigger
          className="flex items-center gap-2 rounded-md px-1 py-1 transition-colors hover:bg-muted/70 focus:bg-muted/70 focus:outline-none data-popup-open:bg-muted/70 sm:gap-3 sm:pl-1 sm:pr-3"
          aria-label={t("openAccountMenu")}
        >
          <Avatar className="size-8">
            {profile?.avatar_url ? (
              <AvatarImage
                src={profile.avatar_url}
                alt={profile.full_name ?? t("defaultAvatar")}
              />
            ) : null}
            <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
              {initial}
            </AvatarFallback>
          </Avatar>
          <span className="hidden text-sm font-medium text-foreground lg:inline">
            {profile?.full_name ?? t("defaultUser")}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          className="min-w-56 bg-popover text-popover-foreground ring-border"
        >
          <div className="px-2 py-1.5">
            <p className="truncate text-sm font-medium text-foreground">
              {profile?.full_name ?? t("defaultUser")}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {profile?.email ?? ""}
            </p>
            {account?.name && account.name !== profile?.full_name ? (
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {account.name}
                {accountRole ? ` · ${tNav(ROLE_KEY[accountRole])}` : ""}
              </p>
            ) : null}
          </div>
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=profile"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <User className="size-4" />
            {t("menuProfile")}
          </DropdownMenuItem>
          <DropdownMenuItem
            render={
              <Link
                href="/settings?tab=whatsapp"
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              />
            }
          >
            <SettingsIcon className="size-4" />
            {t("menuSettings")}
          </DropdownMenuItem>
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem
            onClick={signOut}
            className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
          >
            <LogOut className="size-4" />
            {t("menuSignOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
