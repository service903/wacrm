/**
 * "ITR details for GeM" starter form: the last three income tax returns,
 * as GeM's Tax Assessment section asks for them, with proof for each year.
 *
 * The customer picks each assessment year, so one published form keeps
 * working year after year. WhatsApp allows one upload per page, so each
 * year takes two pages: the figures with the acknowledgement, then the
 * computation.
 */

import type { FormDefinition, FormField, FormPage } from "./definition";

const FIRST_YEAR = 2023;
const LAST_YEAR = 2035;

/** "2023-24" to "2035-36". */
export const ASSESSMENT_YEARS: string[] = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, i) => {
  const y = FIRST_YEAR + i;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
});

const YEARS = [
  { title: "Year 1 (latest)", note: "Start with the latest income tax return you have filed." },
  { title: "Year 2 (previous year)", note: "Now the return for the year before Year 1." },
  { title: "Year 3 (oldest)", note: "Last one: the return for the year before Year 2." },
];

function yearPages(index: number): FormPage[] {
  const n = index + 1;
  const k = `year${n}`;
  const last: FormField[] = n === YEARS.length
    ? [{ key: "declaration", type: "consent", label: "I confirm these details match my filed returns and may be used for my GeM registration", required: true }]
    : [];
  return [
    {
      title: YEARS[index].title,
      fields: [
        { key: `${k}_note`, type: "paragraph", label: `${YEARS[index].note} GeM checks these against your ITR, so please copy them exactly as in the filed return.`, required: false },
        { key: `${k}_assessment_year`, type: "dropdown", label: `Assessment year ${n}`, required: true, options: [...ASSESSMENT_YEARS] },
        { key: `${k}_itr_type`, type: "dropdown", label: `Year ${n} ITR type`, required: true, options: ["ITR-1", "ITR-2", "ITR-3", "ITR-4", "ITR-5", "ITR-6", "ITR-7"] },
        { key: `${k}_ack_no`, type: "short_text", label: `Year ${n} ITR ack. no.`, required: true, check: "itr_ack", helper: "15 digit acknowledgement number for ITR" },
        { key: `${k}_profit`, type: "short_text", label: `Year ${n} profit`, required: true, check: "amount", helper: "Profit and gain from business, in rupees. For a loss, put a minus sign first" },
        { key: `${k}_sales`, type: "short_text", label: `Year ${n} sales`, required: true, check: "amount", helper: "Sale or gross receipts of business, in rupees, without returns and taxes" },
        { key: `${k}_ack_file`, type: "document", label: `Year ${n} ITR acknowledgement (PDF only)`, required: true, pdfOnly: true, helper: "Upload the filed ITR acknowledgement as a PDF file. No photos." },
      ],
    },
    {
      title: `Year ${n} computation`,
      fields: [
        { key: `${k}_computation_file`, type: "document", label: `Year ${n} computation of income (PDF only)`, required: true, pdfOnly: true, helper: "Upload the computation of income as a PDF file. No photos." },
        ...last,
      ],
    },
  ];
}

export function itrGemDefinition(): FormDefinition {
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
      ...YEARS.flatMap((_, i) => yearPages(i)),
    ],
  };
}
