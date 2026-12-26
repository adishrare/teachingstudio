/** Client side of migration 076: the App Store. Prices are in rupees; payment is confirmed by the institute admin until a gateway is connected. */
import { getSupabaseClient } from "./supabase";

export interface StoreApp {
  code: string;
  name: string;
  tagline: string;
  description: string;
  category: "simulator" | "practice" | "tool" | "reference";
  route: string;
  icon: string;
  price: number;
  institutePrice: number | null;
  /** How the caller may open it: free, bought by them, bought by the institute, or via a course. null = not yet. */
  how: "free" | "mine" | "institute" | "course" | null;
  installed: boolean;
  pending: boolean;
}
export interface StoreView { role: "student" | "staff"; instituteAdmin: boolean; apps: StoreApp[] }
export interface StoreOrder { id: string; app: string; scope: "self" | "institute"; price: number; status: "pending" | "paid" | "cancelled"; at: string }
export interface AdminOrder extends StoreOrder { buyer: string; email: string; ref: string | null }
export interface CourseApp { code: string; name: string; tagline: string; route: string; icon: string; price: number; enabled: boolean; how: StoreApp["how"]; mine: StoreApp["how"] }

const MESSAGES: Record<string, string> = {
  not_allowed: "You are not allowed to do that.",
  unknown: "That app is not in the store.",
  free: "That app is free: just install it.",
  owned: "You already have this app.",
  pending: "You already have an order waiting for this app.",
  too_many: "You have several orders waiting. Wait for the institute admin to confirm them first.",
  no_institute_price: "This app is not sold to the whole institute.",
  not_owned: "Buy the app first, then you can use it.",
  not_yours: "That is not your course.",
  ref: "Enter the payment reference.",
  not_pending: "That order is no longer waiting.",
};
export const storeMessage = (code: string) => MESSAGES[code] ?? "That did not work. Please try again.";

const rpc = async <T,>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> => {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data, error } = await sb.rpc(fn, args);
  return error ? null : (data as T);
};

export const priceText = (inr: number) => (inr === 0 ? "Free" : `₹${inr.toLocaleString("en-IN")}`);
export const howText = (h: StoreApp["how"]) => (h === "free" ? "Free" : h === "mine" ? "You own this" : h === "institute" ? "Your institute owns this" : h === "course" ? "Shared by your teacher in the course" : "");

export async function loadStore(): Promise<StoreView | null> {
  const r = await rpc<{ ok: boolean } & StoreView>("store_list");
  return r?.ok ? { role: r.role, instituteAdmin: r.instituteAdmin, apps: r.apps } : null;
}
/** What a visitor who is not signed in sees in the shop window. */
export interface PublicApp { code: string; name: string; tagline: string; description: string; category: StoreApp["category"]; icon: string; price: number; audience: "student" | "teacher" | "both" }
const LOCAL_APPS: PublicApp[] = [{ code: "circuit_lab", name: "Circuit lab", tagline: "Draw a circuit and simulate it.", description: "Build circuits on a canvas and run a real SPICE simulation in the browser.", category: "simulator", icon: "circuit", price: 0, audience: "both" }, { code: "virtual_lab", name: "Virtual lab", tagline: "Interactive experiments you can try on screen.", description: "Try experiments on screen: change things, watch what happens and see why. Starts with classes 6 to 8; more are added for higher classes and college.", category: "simulator", icon: "flask", price: 0, audience: "both" }];
export async function loadPublicStore(): Promise<PublicApp[]> {
  if (!getSupabaseClient()) return LOCAL_APPS;
  return (await rpc<PublicApp[]>("store_public_list")) ?? [];
}
export async function canOpenApp(app: string, course?: string): Promise<boolean> {
  const sb = getSupabaseClient();
  if (!sb) return true; // local preview: no store to ask
  const r = await rpc<{ ok: boolean }>("store_access", { p_app: app, p_course: course ?? null });
  return !!r?.ok;
}
async function act(fn: string, args: Record<string, unknown>): Promise<void> {
  const r = await rpc<{ ok: boolean; error?: string; denied?: string }>(fn, args);
  if (!r) throw new Error("That did not work. Please try again.");
  if (!r.ok) throw new Error(r.denied ? "This needs the institute administrator, signed in with two-step verification." : storeMessage(r.error ?? ""));
}
export const installApp = (app: string) => act("store_install", { p_app: app });
export const uninstallApp = (app: string) => act("store_uninstall", { p_app: app });
export const orderApp = (app: string, scope: "self" | "institute") => act("store_order_create", { p_app: app, p_scope: scope });
export const myOrders = async () => (await rpc<StoreOrder[]>("store_my_orders")) ?? [];
export async function adminOrders(): Promise<AdminOrder[] | null> {
  const r = await rpc<{ ok?: boolean; orders?: AdminOrder[] }>("adm_store_orders");
  return r?.orders ?? null;
}
export const markOrderPaid = (id: string, ref: string) => act("adm_store_mark_paid", { p_order: id, p_ref: ref });
export const cancelOrder = (id: string) => act("adm_store_cancel", { p_order: id });
export async function courseApps(course: string): Promise<{ mode: "teacher" | "student"; apps: CourseApp[] } | null> {
  const r = await rpc<{ ok: boolean; mode: "teacher" | "student"; apps: CourseApp[] }>("course_apps", { p_course: course });
  return r?.ok ? { mode: r.mode, apps: r.apps } : null;
}
export const saveCourseApp = (course: string, app: string, enabled: boolean) => act("course_apps_save", { p_course: course, p_app: app, p_enabled: enabled });
/** Where to open an app: its own page, with the course when a student opens it from a course. */
export const appHref = (route: string, course?: string) => (course ? `${route}?course=${encodeURIComponent(course)}` : route);
