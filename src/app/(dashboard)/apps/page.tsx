"use client";

import Link from "next/link";
import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";

import { useAppNav, type AppItem } from "@/components/layout/app-nav";
import { AppsSetupCard } from "@/components/setup/apps-setup-card";
import { Button } from "@/components/ui/button";
import { arrangeApps, sameLayout, type AppLayout } from "@/lib/apps/layout";

const TILE = "flex w-full flex-col items-center gap-2 rounded-xl p-1 text-center focus-visible:outline-2 focus-visible:outline-primary";
const GRID = "grid grid-cols-3 gap-x-2 gap-y-5 sm:grid-cols-4 md:grid-cols-6";

function Tile({ app, label, count }: { app: AppItem; label: string; count: number }) {
  return (
    <>
      <span
        className={`relative flex h-16 w-16 items-center justify-center rounded-2xl text-white transition-transform group-hover:scale-105 ${app.color}`}
      >
        <app.icon className="h-8 w-8" />
        {count > 0 && (
          <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-semibold text-white">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </span>
      <span className="text-sm leading-tight font-bold text-foreground lg:text-base">{label}</span>
    </>
  );
}

function SortableTile({ app, label }: { app: AppItem; label: string }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: app.href });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "z-10 opacity-60" : undefined}
    >
      <div {...attributes} {...listeners} className={`${TILE} cursor-grab border border-dashed border-border select-none`}>
        <Tile app={app} label={label} count={0} />
      </div>
    </li>
  );
}

/** The app home: every app as a large icon, in an order each person can change. */
export default function AppsPage() {
  const t = useTranslations("Apps");
  const tApp = useTranslations("Sidebar");
  const { apps, unreadChats, unreadNotifications, savedLayout, saveLayout } = useAppNav();
  const counts: Record<string, number> = { "/inbox": unreadChats, "/notifications": unreadNotifications };

  // The arrangement being edited; null when not rearranging.
  const [draft, setDraft] = useState<AppLayout | null>(null);
  const [saving, setSaving] = useState(false);
  const editing = draft !== null;
  const layout = draft ?? arrangeApps(apps, savedLayout);
  const byHref = new Map(apps.map((app) => [app.href, app]));
  const label = (app: AppItem) => tApp(app.labelKey);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // Press and hold on phones, so a swipe still scrolls the page.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    setDraft((current) => current && arrayMove(current, current.indexOf(String(active.id)), current.indexOf(String(over.id))));
  }

  async function done() {
    if (!draft) return;
    setSaving(true);
    // The standard order is stored as nothing, so later changes to it still apply.
    const ok = await saveLayout(sameLayout(draft, arrangeApps(apps, null)) ? null : draft);
    setSaving(false);
    if (ok) setDraft(null);
    else toast.error(t("saveFailed"));
  }

  const shown = layout.flatMap((href) => byHref.get(href) ?? []);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {!editing && <AppsSetupCard />}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {editing ? (
          <>
            <p className="mr-auto text-sm text-muted-foreground">{t("hint")}</p>
            <Button variant="ghost" size="sm" onClick={() => setDraft(arrangeApps(apps, null))} disabled={saving}>
              {t("reset")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDraft(null)} disabled={saving}>
              {t("cancel")}
            </Button>
            <Button size="sm" onClick={done} disabled={saving}>
              {t("done")}
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setDraft(arrangeApps(apps, savedLayout))}>
            {t("rearrange")}
          </Button>
        )}
      </div>
      {editing ? (
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
          <SortableContext items={draft} strategy={rectSortingStrategy}>
            <ul className={GRID}>
              {shown.map((app) => (
                <SortableTile key={app.href} app={app} label={label(app)} />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        <ul className={GRID}>
          {shown.map((app) => (
            <li key={app.href}>
              <Link href={app.href} className={`group ${TILE}`}>
                <Tile app={app} label={label(app)} count={counts[app.href] ?? 0} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
