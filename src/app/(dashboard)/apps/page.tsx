"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";

import { APP_GROUPS, useAppNav } from "@/components/layout/app-nav";

/** The app home: every app as a large icon, in groups. */
export default function AppsPage() {
  const t = useTranslations("Apps");
  const tApp = useTranslations("Sidebar");
  const { apps, unreadChats, unreadNotifications } = useAppNav();
  const counts: Record<string, number> = { "/inbox": unreadChats, "/notifications": unreadNotifications };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {APP_GROUPS.map((group) => {
        const inGroup = apps.filter((app) => app.group === group);
        if (inGroup.length === 0) return null;
        return (
          <section key={group}>
            <h2 className="mb-3 text-sm font-medium text-muted-foreground">{t(group)}</h2>
            <ul className="grid grid-cols-3 gap-x-2 gap-y-5 sm:grid-cols-4 md:grid-cols-6">
              {inGroup.map((app) => (
                <li key={app.href}>
                  <Link
                    href={app.href}
                    className="group flex flex-col items-center gap-2 rounded-xl p-1 text-center focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <span
                      className={`relative flex h-16 w-16 items-center justify-center rounded-2xl text-white transition-transform group-hover:scale-105 ${app.color}`}
                    >
                      <app.icon className="h-8 w-8" />
                      {counts[app.href] > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-semibold text-white">
                          {counts[app.href] > 9 ? "9+" : counts[app.href]}
                        </span>
                      )}
                    </span>
                    <span className="text-sm font-medium text-foreground">{tApp(app.labelKey)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
