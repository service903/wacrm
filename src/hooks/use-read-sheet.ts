"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { fileToCsv, SheetError } from "@/lib/sheets";

/** Reads a chosen CSV or Excel file as CSV text; shows a message and returns null if it can't. */
export function useReadSheet() {
  const t = useTranslations("Sheets");
  return useCallback(
    async (file: File): Promise<string | null> => {
      try {
        return await fileToCsv(file);
      } catch (e) {
        toast.error(t(e instanceof SheetError ? e.code : "unreadable"));
        return null;
      }
    },
    [t],
  );
}
