/** Status chip for a CRM form, from its Meta state. */
export type FormStatusKind = "live" | "changes" | "draft";

export function formStatus(row: {
  meta_status: string | null;
  has_unpublished_changes: boolean;
}): FormStatusKind {
  if (row.meta_status === "PUBLISHED" || row.meta_status === "THROTTLED") {
    return row.has_unpublished_changes ? "changes" : "live";
  }
  return "draft";
}

export const STATUS_CLASSES: Record<FormStatusKind, string> = {
  live: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  changes: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  draft: "border-border bg-muted text-muted-foreground",
};
