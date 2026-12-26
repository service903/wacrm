"use client";

import { useEffect, useState } from "react";

import { FeedbackDialog } from "@/components/feedback/feedback-dialog";

/** Asks the account owner for feedback when it is due (30 days in). */
export function FeedbackPrompt() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // A few seconds in, so it never lands before the page does.
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/feedback", { cache: "no-store" });
        const data = await res.json();
        if (data?.ask) setOpen(true);
      } catch {
        // Offline: ask another time.
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, []);

  return open ? <FeedbackDialog open onClose={() => setOpen(false)} /> : null;
}
