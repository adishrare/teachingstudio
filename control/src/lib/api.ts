/** Every change goes through a named command in the database (the same commands an agent will use). */
import { supabase } from "./supabase";
import type { Channel } from "./types";

async function cmd<T = { ok: boolean; id?: string }>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const api = {
  customerSave: (a: { id: string | null; kind: string; name: string; email: string; phone: string; city: string; country: string; notes: string; status?: string | null }) =>
    cmd("cmd_customer_save", { p_id: a.id, p_kind: a.kind, p_name: a.name, p_email: a.email, p_phone: a.phone, p_city: a.city, p_country: a.country, p_notes: a.notes, p_status: a.status ?? null }),
  accountLink: (customer: string, email: string, role: string, note: string) => cmd("cmd_account_link", { p_customer: customer, p_email: email, p_edu_role: role, p_note: note }),
  accountUnlink: (id: string) => cmd("cmd_account_unlink", { p_account: id }),
  domainSet: (customer: string, domain: string, on: boolean) => cmd("cmd_domain_set", { p_customer: customer, p_domain: domain, p_on: on }),
  planSave: (a: Record<string, unknown>) =>
    cmd("cmd_plan_save", { p_id: a.id, p_code: a.code, p_name: a.name, p_description: a.description, p_audience: a.audience, p_billing: a.billing, p_price_minor: a.price_minor, p_currency: a.currency, p_trial_days: a.trial_days, p_limits: a.limits, p_features: a.features, p_store_product_id: a.store_product_id, p_is_draft: a.is_draft, p_active: a.active }),
  subscriptionSave: (a: { id: string | null; customer: string; plan: string; status: string; channel: Channel; starts_on: string; ends_on: string | null; grace_days: number; limits: object; features: object; contract_ref: string; auto_renew: boolean; external_ref: string; note: string }) =>
    cmd("cmd_subscription_save", { p_id: a.id, p_customer: a.customer, p_plan: a.plan, p_status: a.status, p_channel: a.channel, p_starts_on: a.starts_on, p_ends_on: a.ends_on, p_grace_days: a.grace_days, p_limits_override: a.limits, p_features_override: a.features, p_contract_ref: a.contract_ref, p_auto_renew: a.auto_renew, p_external_ref: a.external_ref, p_note: a.note }),
  paymentRecord: (a: { customer: string; subscription: string | null; channel: Channel; txn: string; amount_minor: number; currency: string; tax_minor: number; fee_minor: number; status: string; paid_at: string | null; payer_name: string; payer_email: string; method: string; note: string }) =>
    cmd<{ ok: boolean; id: string; duplicate: boolean }>("cmd_payment_record", { p_customer: a.customer, p_subscription: a.subscription, p_channel: a.channel, p_external_txn_id: a.txn, p_amount_minor: a.amount_minor, p_currency: a.currency, p_tax_minor: a.tax_minor, p_fee_minor: a.fee_minor, p_status: a.status, p_paid_at: a.paid_at, p_payer_name: a.payer_name, p_payer_email: a.payer_email, p_method: a.method, p_note: a.note, p_raw: null }),
  paymentRefund: (payment: string, amount_minor: number, txn: string, note: string) => cmd("cmd_payment_refund", { p_payment: payment, p_amount_minor: amount_minor, p_external_txn_id: txn, p_note: note }),
  paymentSettle: (payment: string, status: "succeeded" | "failed") => cmd("cmd_payment_settle", { p_payment: payment, p_status: status }),
  staffInvite: (email: string, role: string) => cmd<{ ok: boolean; active_now: boolean }>("cmd_staff_invite", { p_email: email, p_role: role }),
  staffSet: (user: string, role: string, active: boolean) => cmd("cmd_staff_set", { p_user: user, p_role: role, p_active: active }),
  settingSet: (key: string, value: unknown) => cmd("cmd_setting_set", { p_key: key, p_value: value }),
  planCredits: (plan: string, monthly: number, signup: number) => cmd("cmd_plan_credits", { p_plan: plan, p_monthly: monthly, p_signup: signup }),
  creditGrant: (customer: string, amount: number, bucket: "signup" | "purchased", reason: string) => cmd<{ duplicate: boolean; balance: CreditBalance }>("cmd_credit_grant", { p_customer: customer, p_amount: amount, p_bucket: bucket, p_reason: reason, p_idem: null }),
  credits: (customer: string) => cmd<CreditBalance>("customer_credits", { p_customer: customer }),
  entitlements: (customer: string) => cmd<import("./types").Entitlements>("customer_entitlements", { p_customer: customer }),
  planAi: (plan: string, tier: string, purchasedClaude: boolean) => cmd("cmd_plan_ai", { p_plan: plan, p_tier: tier, p_purchased_claude: purchasedClaude }),
  aiTaskSet: (task: string, credits: number, active: boolean) => cmd("cmd_ai_task_set", { p_task: task, p_credits: credits, p_active: active }),
  aiRouteSet: (task: string, tier: string, steps: AiStep[]) => cmd("cmd_ai_route_set", { p_task: task, p_tier: tier, p_steps: steps }),
  aiPriceSet: (provider: string, model: string, usdIn: number, usdOut: number, usdCache: number) => cmd("cmd_ai_price_set", { p_provider: provider, p_model: model, p_in: usdIn, p_out: usdOut, p_cache: usdCache }),
  aiSpend: () => cmd<AiSpend>("ai_spend_summary", {}),
  promotedAdd: (emails: string) => cmd<PromotedAdd>("cmd_promoted_add", { p_emails: emails }),
  promotedRemove: (customer: string) => cmd("cmd_promoted_remove", { p_customer: customer }),
  promotedList: () => cmd<PromotedRow[]>("promoted_list", {}),
  dashboard: () => cmd<Dashboard>("dashboard_stats", {}),
  creditOverview: () => cmd<CreditOverview>("cmd_credit_overview", {}),
  creditUsage: (group: string | null, limit = 100) => cmd<CreditUsage>("cmd_credit_usage", { p_group: group, p_limit: limit }),
  researchSave: (category: string, rows: unknown[]) => cmd<{ ok: boolean; received?: number; added?: number; error?: string }>("cmd_research_save", { p_category: category, p_rows: rows }),
  researchSummary: () => cmd<ResearchSummary>("cmd_research_summary", {}),
  researchPage: (category: string, after: string, limit = 1000) => cmd<Record<string, unknown>[]>("cmd_research_page", { p_category: category, p_after: after, p_limit: limit }),
  claimInvite: () => cmd<{ ok: boolean; role: string | null }>("claim_staff_invite", {}),
};

export interface AiStep { provider: "gemini" | "groq" | "claude"; model?: string }
export interface AiSpend {
  claude: { on: boolean; spentInr: number; capInr: number; ceilingInr: number; percent: number; revenueInr: number; blocked: boolean };
  freePool: { capacity: number; used: number; reserved: number; available: number; renewsAt: string };
  byProvider: { provider: string; calls: number; inTokens: number; outTokens: number; costInr: number }[];
  byTask: { task: string; provider: string; calls: number; costInr: number }[];
}
export interface PromotedAdd { ok: boolean; added: string[]; already: string[]; skipped: { email: string; reason: string }[]; invalid: string[] }
export interface PromotedRow { customerId: string; name: string; email: string; status: string; since: string; overrides: boolean; credits: CreditBalance }

export interface CreditBalance { monthly: number; monthlyAllowance: number; signup: number; purchased: number; total: number }

export interface Dashboard {
  customers: { person: number; institute: number; suspended: number };
  subscriptions: Record<string, number>;
  expiringSoon: number;
  inGrace: number;
  pendingPayments: number;
  revenueThisMonth: { currency: string; channel: string; net_minor: number }[];
}

export type CreditGroup = "teachers" | "students" | "promoted" | "institutes" | "other";
export interface CreditOverview { groups: { group: CreditGroup; customers: number; offered: number; used: number; left: number }[]; periodStart: string }
export interface CreditUsage {
  actions: { action: string; credits: number; calls: number }[];
  recent: { at: string; customer: string; email: string | null; group: CreditGroup; action: string | null; credits: number; kind: "spend" | "refund" }[];
}

export interface ResearchSummary {
  categories: Record<string, number>;
  institutes: { institute: string; category: string; rows: number; students: number }[];
  lastImports: { category: string; received: number; added: number; at: string }[];
}
