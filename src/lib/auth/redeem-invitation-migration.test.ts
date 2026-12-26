import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = join(process.cwd(), "supabase", "migrations");

const migrations = readdirSync(migrationsDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));

const tablesWithoutDomainData = new Set([
  "profiles",
  "account_invitations",
  "member_presence",
  "pending_message_statuses",
  // Per-device notification endpoints, not business data; they follow
  // the user to the new account on the next page load.
  "push_subscriptions",
  // Every ad referral belongs to a contact (contact_id NOT NULL), and the
  // contacts check already refuses an old account that has any.
  "ad_referrals",
  // Migration 066. Connected pages and payment settings are settings,
  // not customer data. Leads, payments and calls are created together
  // with a contact (or a conversation), which the contacts check covers.
  "facebook_pages",
  "facebook_leads",
  "payment_settings",
  "payments",
  "calls",
  // Migration 072. CRM fee payments to the operator are kept (SET NULL)
  // when an account goes, so they never block or vanish with one.
  "billing_payments",
  // Migration 075. A connected shop is a setting (like facebook_pages),
  // and its event log only records what was sent; every message sent
  // comes with a contact, which the contacts check covers.
  "store_connections",
  "store_events",
  // Migration 085. Payment reminder settings are only settings; the
  // invoices they chase are checked already.
  "payment_reminder_settings",
  "status_settings",
  "deal_status_updates",
  "document_checklists",
  "deal_checklists",
  "deal_checklist_items",
  "checklist_settings",
  // Reviews and e-sign (088, 089): server-written, members read only.
  "review_settings",
  "review_requests",
  "agreement_templates",
  "signature_requests",
  "esign_settings",
  // Daily owner summary (090): admin writes through the API.
  "daily_summary_settings",
  // Compliance reminders (095): the reminders are settings, and every
  // send belongs to a contact, which the contacts check covers.
  "compliance_reminders",
  "compliance_reminder_sends",
  // News and updates (098): the posts are content the business wrote,
  // and every send belongs to a contact, which the contacts check covers.
  "news_posts",
  "news_sends",
  // Clinic tokens (101): settings, and tokens that belong to a contact
  // or a walk-in for the day; server-written, members read only.
  "clinic_queue_settings",
  "clinic_tokens",
  // School tools (migration 102): students of the account, shared by its members.
  "school_settings",
  "students",
  // Exam results (103): exams and per-student results, server-written.
  "exams",
  "exam_results",
  // Absence alerts (104): one per student per day, server-written.
  "absence_alerts",
  // Fee schedules (105): plans, terms and one bill per student per term.
  "fee_plans",
  "fee_terms",
  "fee_invoices",
  // Construction projects (107): settings, projects that belong to an
  // owner contact, their stages and updates; server-written.
  "project_settings",
  "projects",
  "project_stages",
  "project_updates",
  // Project files (117) live inside a project, like its stages.
  "project_files",
  // Sharing links (118) point at files and folders, which are checked.
  "drive_shares",
  // AI replies held for approval (111): drafts in a chat, which belongs
  // to a contact; server-written, members read only.
  "ai_reply_drafts",
  // Email series (112): a series' emails are email_campaigns rows and its
  // people come from email_list_members, both already checked.
  "email_series",
  "email_series_enrollments",
  // Campaigns (122): messages, people and sends live inside a campaign,
  // which is checked.
  "marketing_campaign_steps",
  "marketing_campaign_people",
  "marketing_campaign_sends",
  // Closed hours reply (126): settings, and one reply record per contact.
  "closed_hours_settings",
  "closed_hours_replies",
  // Only a number counter; it exists only where a quotation does.
  "proforma_counters",
  // The same for payment receipts, which belong to invoices.
  "receipt_counters",
  // Feedback about the app itself (130), not the business's own data.
  "app_feedback",
]);

function accountScopedTables(): Set<string> {
  const tables = new Set<string>();
  const accountForeignKey = /\baccount_id\s+uuid\b[^,;]*references\s+(?:public\.)?accounts\s*\(\s*id\s*\)/i;
  const tableName = /(?:create\s+table(?:\s+if\s+not\s+exists)?|alter\s+table)\s+(?:public\.)?(\w+)/i;
  for (const { sql } of migrations) {
    for (const statement of sql.split(";")) {
      if (!accountForeignKey.test(statement)) continue;
      const match = statement.match(tableName);
      if (match) tables.add(match[1].toLowerCase());
    }
  }
  return tables;
}

function latestFunctionBody(functionName: string): string {
  const header = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${functionName}\\s*\\(`, "i");
  const latest = migrations.filter(({ sql }) => header.test(sql)).at(-1);
  if (!latest) throw new Error(`${functionName} is not defined in any migration`);
  const start = latest.sql.search(header);
  const bodyStart = latest.sql.indexOf("$$", start);
  const bodyEnd = latest.sql.indexOf("$$", bodyStart + 2);
  return latest.sql.slice(bodyStart + 2, bodyEnd);
}

describe("redeem_invitation migration", () => {
  const body = latestFunctionBody("redeem_invitation");

  it("finds the account-scoped tables it is meant to guard", () => {
    const tables = accountScopedTables();
    expect(tables).toContain("contacts");
    expect(tables).toContain("api_keys");
    expect(tables).toContain("quick_replies");
  });

  it("checks every account-scoped table for data before deleting the old account", () => {
    const missing = [...accountScopedTables()]
      .filter((table) => !tablesWithoutDomainData.has(table))
      .filter((table) => !new RegExp(`from\\s+${table}\\s+where\\s+account_id\\s*=\\s*v_old_account_id`, "i").test(body));
    expect(missing).toEqual([]);
  });

  it("refuses when the old account has other members", () => {
    expect(body).toMatch(/from\s+profiles\s+where\s+account_id\s*=\s*v_old_account_id\s+and\s+user_id\s*<>\s*v_caller_id/i);
  });
});

describe("member RPC migrations", () => {
  it.each(["set_member_role", "remove_account_member", "transfer_account_ownership"])(
    "%s locks the caller and target profiles in user_id order",
    (functionName) => {
      expect(latestFunctionBody(functionName)).toMatch(
        /from\s+profiles\s+where\s+user_id\s+in\s*\(\s*auth\.uid\(\),\s*p_\w+\s*\)\s+order\s+by\s+user_id\s+for\s+update/i,
      );
    },
  );
});
