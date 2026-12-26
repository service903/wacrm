import type { Expense, MonthFigures } from "@/lib/expenses/expenses";

export interface ExpensesData {
  month: string;
  isAdmin: boolean;
  userId: string;
  expenses: Expense[];
  claims: Expense[];
  unbilled: Expense[];
  phones: Record<string, string | null>;
  contacts: Record<string, string>;
  projects: { id: string; name: string; contact_id: string | null }[];
  people: Record<string, string>;
  invoices: Record<string, { id: string; number: string; status: string }>;
  report: { categories: { category: string; amount: number }[]; months: MonthFigures[] } | null;
}
