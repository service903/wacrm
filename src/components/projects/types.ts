import type { ProjectKind, ProjectStatus, StageStatus } from "@/lib/projects/plan";

export interface Project {
  id: string;
  contact_id: string | null;
  deal_id: string | null;
  name: string;
  site: string;
  kind: ProjectKind;
  contract_value: number;
  gst_rate: number;
  hsn: string;
  due_days: number;
  status: ProjectStatus;
  start_date: string | null;
  notes: string;
  created_at: string;
}

export interface Stage {
  id: string;
  project_id: string;
  position: number;
  name: string;
  percent: number;
  status: StageStatus;
  started_at: string | null;
  done_at: string | null;
  invoice_id: string | null;
  billed_at: string | null;
  bill_error: string | null;
  assigned_to?: string | null;
  due_date?: string | null;
}

export interface ProjectTask {
  id: string;
  title: string;
  status: "open" | "done";
  started_at: string | null;
  due_at: string | null;
  assigned_to: string | null;
}

export interface ProjectFile {
  id: string;
  name: string;
  path: string;
  size_bytes: number;
  created_at: string;
}

export interface Member {
  user_id: string;
  full_name: string;
}

export interface StageInvoice {
  id: string;
  number: string;
  status: string;
  total: number;
  due_date: string | null;
  sent_at?: string | null;
  send_error?: string | null;
}

export interface Update {
  id: string;
  stage_id: string | null;
  body: string;
  photos: string[];
  send_status: "sent" | "partly_sent" | "failed" | "not_sent";
  error: string | null;
  created_at: string;
}

export interface OwnerContact {
  id: string;
  name: string | null;
  phone: string | null;
}

export const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(paise) / 100);
