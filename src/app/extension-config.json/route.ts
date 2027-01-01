/**
 * The browser extension "Add to my library" reads this file to learn where the online system is.
 * It holds only public values that every page of the app already carries (the project address and the
 * public "anon" key). No secret is ever placed here; what a person may do is decided by their own sign-in
 * and by the database's row-level security.
 */
import { captchaEnabled } from "@/lib/captcha";

export const dynamic = "force-static";

export function GET() {
  return Response.json({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "",
    /** Whether sign-in asks for the bot check (the extension cannot show it). */
    captcha: captchaEnabled,
  });
}
