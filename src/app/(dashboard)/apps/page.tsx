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
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";

import { useAppNav, type AppItem } from "@/components/layout/app-nav";
import { Button } from "@/components/ui/button";
import { APP_GROUPS, arrangeApps, groupOf, moveApp, sameLayout, type AppGroup, type AppLayout } from "@/lib/apps/layout";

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
      <span className="text-sm font-medium text-foreground">{label}</span>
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

/** A group while rearranging: its apps can be dragged, and it takes drops even when empty. */
function EditGroup({ group, apps, label, empty }: { group: AppGroup; apps: AppItem[]; label: (app: AppItem) => string; empty: string }) {
  const { setNodeRef } = useDroppable({ id: group });
  return (
    <SortableContext items={apps.map((app) => app.href)} strategy={rectSortingStrategy}>
      <ul ref={setNodeRef} className={`${GRID} min-h-24`}>
        {apps.map((app) => (
          <SortableTile key={app.href} app={app} label={label(app)} />
        ))}
        {apps.length === 0 && (
          <li className="col-span-full flex items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground">
            {empty}
          </li>
        )}
      </ul>
    </SortableContext>
  );
}

/** The app home: every app as a large icon, in groups each person can arrange. */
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

  // Moving into another group happens while dragging, so the grid makes
  // room; ordering inside a group is settled on drop.
  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const href = String(active.id);
    const target = String(over.id);
    setDraft((current) => {
      if (!current) return current;
      const to = APP_GROUPS.find((group) => group === target) ?? groupOf(current, target);
      return groupOf(current, href) === to ? current : moveApp(current, href, target);
    });
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over) return;
    const href = String(active.id);
    const target = String(over.id);
    setDraft((current) => {
      if (!current) return current;
      const group = groupOf(current, href);
      if (!group || groupOf(current, target) !== group) return current;
      const list = [...current[group]];
      const to = list.indexOf(target);
      list.splice(list.indexOf(href), 1);
      list.splice(to, 0, href);
      return { ...current, [group]: list };
    });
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

  const sections = APP_GROUPS.map((group) => {
    const inGroup = layout[group].flatMap((href) => byHref.get(href) ?? []);
    if (inGroup.length === 0 && !editing) return null;
    return (
      <section key={group}>
        <h2 className="mb-3 text-sm font-medium text-muted-foreground">{t(group)}</h2>
        {editing ? (
          <EditGroup group={group} apps={inGroup} label={label} empty={t("drop")} />
        ) : (
          <ul className={GRID}>
            {inGroup.map((app) => (
              <li key={app.href}>
                <Link href={app.href} className={`group ${TILE}`}>
                  <Tile app={app} label={label(app)} count={counts[app.href] ?? 0} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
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
        <DndContext sensors={sensors} collisionDetection={closestCorners} onDragOver={onDragOver} onDragEnd={onDragEnd}>
          <div className="space-y-6">{sections}</div>
        </DndContext>
      ) : (
        sections
      )}
    </div>
  );
}
