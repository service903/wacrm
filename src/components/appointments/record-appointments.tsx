"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useCan } from "@/hooks/use-can";

import { AppointmentDialog, type AppointmentItem } from "./appointment-dialog";
import { AppointmentCard, useMembers } from "./calendar-manager";

type ContactLite = { id: string; name: string | null; phone: string | null };

/** Appointments for one contact (contact panel) or one deal (deal panel). */
export function RecordAppointments({
  contact,
  deal,
}: {
  contact: ContactLite | null;
  deal?: { id: string; title: string; contact_id: string | null } | null;
}) {
  const t = useTranslations("Calendar");
  const canEdit = useCan("send-messages");
  const members = useMembers();
  const [items, setItems] = useState<AppointmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AppointmentItem | null>(null);
  const [open, setOpen] = useState(false);

  const key = deal ? `deal_id=${deal.id}` : contact ? `contact_id=${contact.id}` : "";
  const load = useCallback(async () => {
    if (!key) return;
    try {
      const res = await fetch(`/api/appointments?${key}`, { cache: "no-store" });
      const data = await res.json();
      if (res.ok) setItems(data.appointments ?? []);
    } finally {
      setLoading(false);
    }
  }, [key]);

  useEffect(() => {
    void load();
  }, [load]);

  const now = Date.now();
  const upcoming = items.filter((a) => Date.parse(a.ends_at) >= now).reverse();
  const past = items.filter((a) => Date.parse(a.ends_at) < now);

  return (
    <div className="space-y-3">
      {canEdit && (
        <Button
          size="sm"
          onClick={() => {
            setEditing(null);
            setOpen(true);
          }}
        >
          <Plus className="mr-1 size-4" />
          {t("newAppointment")}
        </Button>
      )}
      {loading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="size-5 animate-spin text-primary" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t("noneForRecord")}</p>
      ) : (
        <div className="space-y-3">
          {[
            ["upcoming", upcoming],
            ["past", past],
          ].map(([label, list]) =>
            (list as AppointmentItem[]).length ? (
              <div key={label as string} className="space-y-1.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t(label as "upcoming" | "past")}</p>
                {(list as AppointmentItem[]).map((a) => (
                  <AppointmentCard
                    key={a.id}
                    a={a}
                    members={members}
                    showDate
                    onClick={() => {
                      setEditing(a);
                      setOpen(true);
                    }}
                  />
                ))}
              </div>
            ) : null,
          )}
        </div>
      )}
      <AppointmentDialog
        open={open}
        onOpenChange={setOpen}
        appointment={editing}
        fixedContact={contact}
        fixedDeal={deal ?? null}
        members={members}
        onSaved={() => void load()}
      />
    </div>
  );
}
