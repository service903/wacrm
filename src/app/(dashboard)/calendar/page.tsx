"use client";

import { Suspense } from "react";

import { CalendarManager } from "@/components/appointments/calendar-manager";

export default function CalendarPage() {
  return (
    <Suspense fallback={null}>
      <CalendarManager />
    </Suspense>
  );
}
