/** The bot check at registration and sign-in (Cloudflare Turnstile). Off until a site key is set, so local previews still work. */
export const CAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
export const captchaEnabled = CAPTCHA_SITE_KEY.length > 10;

/** Options for a Supabase sign-in call: carries the token only when there is one. */
export function captchaOption(token: string | null): { captchaToken?: string } {
  return token ? { captchaToken: token } : {};
}

/** Sign-in services answer a missing or failed check with a message that mentions the captcha. */
export function isCaptchaError(e: { message?: string; code?: string } | null | undefined): boolean {
  return /captcha/i.test(`${e?.code ?? ""} ${e?.message ?? ""}`);
}
