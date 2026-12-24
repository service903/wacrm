/**
 * "ITR details for GeM" starter form: the last three income tax returns,
 * as GeM's Tax Assessment section asks for them, with proof for each year.
 *
 * WhatsApp allows one upload per page, so each year takes two pages: the
 * figures with the acknowledgement, then the computation.
 */

import type { FormDefinition, FormField, FormPage } from "./definition";

/** The last three assessment years (as their first year), newest first. */
export function itrAssessmentYears(now: Date): number[] {
  // Returns with an audit are due on 31 October, so a new year counts from November.
  const latest = now.getMonth() >= 10 ? now.getFullYear() : now.getFullYear() - 1;
  return [latest, latest - 1, latest - 2];
}

/** 2026 > "2026-27" */
function span(year: number): string {
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
}

function yearPages(year: number, isLast: boolean): FormPage[] {
  const ay = span(year);
  const k = `ay_${year}`;
  const last: FormField[] = isLast
    ? [{ key: "declaration", type: "consent", label: "I confirm these details match my filed returns and may be used for my GeM registration", required: true }]
    : [];
  return [
    {
      title: `Assessment year ${ay}`,
      fields: [
        { key: `${k}_note`, type: "paragraph", label: `Return for income earned in ${span(year - 1)}. GeM checks these against your ITR, so please copy them exactly as in the filed return.`, required: false },
        { key: `${k}_itr_type`, type: "dropdown", label: `ITR type ${ay}`, required: true, options: ["ITR-1", "ITR-2", "ITR-3", "ITR-4", "ITR-5", "ITR-6", "ITR-7"] },
        { key: `${k}_ack_no`, type: "short_text", label: `Ack. no. ${ay}`, required: true, check: "itr_ack", helper: "15 digit acknowledgement number for ITR" },
        { key: `${k}_profit`, type: "short_text", label: `Profit ${ay}`, required: true, check: "amount", helper: "Profit and gain from business, in rupees. For a loss, put a minus sign first" },
        { key: `${k}_sales`, type: "short_text", label: `Sales ${ay}`, required: true, check: "amount", helper: "Sale or gross receipts of business, in rupees, without returns and taxes" },
        { key: `${k}_ack_file`, type: "document", label: `ITR acknowledgement ${ay} (PDF only)`, required: true, pdfOnly: true, helper: "Upload the filed ITR acknowledgement as a PDF file. No photos." },
      ],
    },
    {
      title: `Computation ${ay}`,
      fields: [
        { key: `${k}_computation_file`, type: "document", label: `Computation of income ${ay} (PDF only)`, required: true, pdfOnly: true, helper: "Upload the computation of income as a PDF file. No photos." },
        ...last,
      ],
    },
  ];
}

export function itrGemDefinition(now: Date): FormDefinition {
  const years = itrAssessmentYears(now);
  return {
    submitLabel: "Submit ITR details",
    intro: "GeM asks for your income tax returns of the last 3 years. Please keep the ITR acknowledgement and computation of each year ready. All uploads must be PDF files.",
    sendMessage:
      "For your GeM registration, we need your income tax return details for the last 3 years. Please keep the ITR acknowledgement and computation of each year ready as PDF files (photos are not accepted), then tap the button below to fill in the form.",
    sendButton: "Fill ITR details",
    thankYouMessage:
      "Dear {{name}},\n\nThank you, we have received your ITR details and documents for GeM registration. Our team will check them and contact you if anything else is needed.",
    pages: [
      {
        title: "Business details",
        fields: [
          { key: "business_name", type: "short_text", label: "Business name", required: true, helper: "As on the PAN card" },
          {
            key: "business_type",
            type: "dropdown",
            label: "Business type",
            required: true,
            options: ["Proprietorship", "Partnership or LLP", "Company", "Trust or Society", "Other"],
          },
          { key: "business_pan", type: "short_text", label: "Business PAN", required: true, check: "pan", helper: "10 characters, for example ABCDE1234F" },
        ],
      },
      ...years.flatMap((y, i) => yearPages(y, i === years.length - 1)),
    ],
  };
}
