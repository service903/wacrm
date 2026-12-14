"use client";

import { Suspense } from "react";

import { ProjectsPage } from "@/components/projects/projects-page";

export default function Projects() {
  return (
    <Suspense>
      <ProjectsPage />
    </Suspense>
  );
}
