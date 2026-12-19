/**
 * Server-side form ↔ Meta Flow sync. Only called from API routes, after
 * the caller's role has been checked.
 */

import { supabaseServiceRole } from "@/lib/supabase/admin";
import { decrypt } from "@/lib/whatsapp/encryption";
import {
  createFlow,
  deleteFlow,
  deprecateFlow,
  getFlowInfo,
  publishFlow,
  updateFlowJson,
  updateFlowMetadata,
  type FlowValidationError,
} from "@/lib/whatsapp/meta-api";

import { type FormDefinition, validateDefinition } from "./definition";
import type { FlowImage } from "./banner";
import { buildFlowJson } from "./flow-json";

export interface WabaContext {
  wabaId: string;
  accessToken: string;
}

/** The account's WABA id + decrypted token, or a user-facing error. */
export async function getWabaContext(
  accountId: string,
): Promise<{ ok: true; ctx: WabaContext } | { ok: false; error: string }> {
  const { data, error } = await supabaseServiceRole()
    .from("whatsapp_config")
    .select("waba_id, access_token")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error || !data?.access_token) {
    return { ok: false, error: "Connect WhatsApp in Settings first." };
  }
  if (!data.waba_id) {
    return { ok: false, error: "The WhatsApp Business Account ID is missing in Settings > WhatsApp." };
  }
  return { ok: true, ctx: { wabaId: data.waba_id, accessToken: decrypt(data.access_token) } };
}

export interface FormRow {
  id: string;
  name: string;
  category: string;
  definition: FormDefinition;
  meta_flow_id: string | null;
  flow_ids: string[];
  meta_status: string | null;
}

export interface PublishOutcome {
  ok: boolean;
  /** Messages for the person building the form. */
  errors: string[];
  metaFlowId: string | null;
  metaStatus: string | null;
  flowIds: string[];
}

/** Meta's validation errors as readable lines. */
export function describeValidationErrors(list: FlowValidationError[]): string[] {
  return list.map((e) => {
    const msg = e.message || e.error || "Meta rejected the form.";
    const path = e.pointers?.[0]?.path;
    return path ? `${msg} (${path})` : msg;
  });
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Make Meta's copy of the form match `form.definition` and publish it.
 *
 * - No linked Flow yet (or it was retired): create one, then publish.
 * - Linked Flow: replace its JSON and publish again. Meta lets Flows
 *   created since late 2024 be edited after publishing; if it refuses
 *   (an older Flow), a new Flow is created and published and the old
 *   one is retired, so customers only ever get the latest version.
 */
export async function publishForm(
  form: FormRow,
  ctx: WabaContext,
  image: FlowImage | null = null,
): Promise<PublishOutcome> {
  const base = {
    metaFlowId: form.meta_flow_id,
    metaStatus: form.meta_status,
    flowIds: form.flow_ids ?? [],
  };

  const valid = validateDefinition(form.definition);
  if (!valid.ok) return { ok: false, errors: valid.errors, ...base };

  const flowJson = JSON.stringify(buildFlowJson(form.definition, { name: form.name, image }));
  const categories = [form.category];

  const createAndPublish = async (previous: string | null): Promise<PublishOutcome> => {
    const flowIds = [...base.flowIds];
    // Flow names are effectively unique per WhatsApp account; versions
    // after the first get a suffix.
    const names = flowIds.length === 0 ? [form.name] : [];
    names.push(`${form.name} (v${flowIds.length + 1})`, `${form.name} (${Date.now().toString(36)})`);

    let created: { id: string; validationErrors: FlowValidationError[] } | null = null;
    let lastError = "";
    for (const name of names) {
      try {
        created = await createFlow({ ...ctx, name: name.slice(0, 200), categories, flowJson });
        break;
      } catch (err) {
        lastError = errorText(err);
      }
    }
    if (!created) {
      return { ok: false, errors: [`Meta could not create the form: ${lastError}`], ...base };
    }
    flowIds.push(created.id);
    if (created.validationErrors.length) {
      return {
        ok: false,
        errors: describeValidationErrors(created.validationErrors),
        metaFlowId: created.id,
        metaStatus: "DRAFT",
        flowIds,
      };
    }
    try {
      await publishFlow({ flowId: created.id, accessToken: ctx.accessToken });
    } catch (err) {
      return {
        ok: false,
        errors: [`Meta did not publish the form: ${errorText(err)}`],
        metaFlowId: created.id,
        metaStatus: "DRAFT",
        flowIds,
      };
    }
    if (previous) {
      // Best effort: the old version stops being sendable.
      await deprecateFlow({ flowId: previous, accessToken: ctx.accessToken }).catch(() => undefined);
    }
    return { ok: true, errors: [], metaFlowId: created.id, metaStatus: "PUBLISHED", flowIds };
  };

  const retired = form.meta_status === "DEPRECATED" || form.meta_status === "BLOCKED";
  if (!form.meta_flow_id || retired) {
    return createAndPublish(null);
  }

  const flowId = form.meta_flow_id;
  let validationErrors: FlowValidationError[];
  try {
    ({ validationErrors } = await updateFlowJson({ flowId, accessToken: ctx.accessToken, flowJson }));
  } catch {
    // Meta won't edit this Flow (e.g. a published one from before
    // editable Flows): publish the new version as a fresh Flow.
    return createAndPublish(form.meta_status === "PUBLISHED" ? flowId : null);
  }
  if (validationErrors.length) {
    return { ok: false, errors: describeValidationErrors(validationErrors), ...base };
  }

  await updateFlowMetadata({
    flowId,
    accessToken: ctx.accessToken,
    name: form.name,
    categories,
  }).catch(() => undefined); // a rename clash shouldn't block publishing

  try {
    await publishFlow({ flowId, accessToken: ctx.accessToken });
  } catch (err) {
    // Publishing an already-published (now edited) Flow may be refused
    // as a no-op; trust Meta's reported status.
    const info = await getFlowInfo({ flowId, accessToken: ctx.accessToken }).catch(() => null);
    if (info?.status !== "PUBLISHED") {
      const problems = info ? describeValidationErrors(info.validationErrors) : [];
      return {
        ok: false,
        errors: problems.length ? problems : [`Meta did not publish the form: ${errorText(err)}`],
        ...base,
        metaStatus: info?.status ?? base.metaStatus,
      };
    }
  }
  return { ok: true, errors: [], metaFlowId: flowId, metaStatus: "PUBLISHED", flowIds: base.flowIds };
}

/** Remove the form from Meta: delete a draft, retire a published one. */
export async function retireFormOnMeta(form: FormRow, ctx: WabaContext): Promise<void> {
  if (!form.meta_flow_id) return;
  const args = { flowId: form.meta_flow_id, accessToken: ctx.accessToken };
  if (form.meta_status === "DRAFT") {
    await deleteFlow(args).catch(() => deprecateFlow(args).catch(() => undefined));
  } else if (form.meta_status !== "DEPRECATED") {
    await deprecateFlow(args).catch(() => undefined);
  }
}
