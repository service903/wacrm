"use client";

import { Suspense } from "react";

import { DrivePage } from "@/components/drive/drive-page";

export default function Documents() {
  return (
    <Suspense>
      <DrivePage />
    </Suspense>
  );
}
