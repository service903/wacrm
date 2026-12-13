"use client";

import { GraduationCap } from "lucide-react";
import { useTranslations } from "next-intl";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { AbsenceTab } from "./absence-tab";
import { FeesTab } from "./fees-tab";
import { ResultsTab } from "./results-tab";
import { StudentsTab } from "./students-tab";

/** The School page (migration 102 onwards). */
export function SchoolPage() {
  const t = useTranslations("School");
  return (
    <div className="space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold text-foreground">
          <GraduationCap className="size-5 text-primary" /> {t("title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <Tabs defaultValue="students">
        <TabsList>
          <TabsTrigger value="students">{t("tabStudents")}</TabsTrigger>
          <TabsTrigger value="absence">{t("tabAbsence")}</TabsTrigger>
          <TabsTrigger value="results">{t("tabResults")}</TabsTrigger>
          <TabsTrigger value="fees">{t("tabFees")}</TabsTrigger>
        </TabsList>
        <TabsContent value="students" className="pt-3">
          <StudentsTab />
        </TabsContent>
        <TabsContent value="absence" className="pt-3">
          <AbsenceTab />
        </TabsContent>
        <TabsContent value="results" className="pt-3">
          <ResultsTab />
        </TabsContent>
        <TabsContent value="fees" className="pt-3">
          <FeesTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
