/**
 * Headers on every response (next.config.ts). What each one stops:
 *
 *  - Content-Security-Policy: where scripts, styles, frames and connections
 *    may come from. Scripts are this site plus Cloudflare Turnstile; data
 *    goes only to this site and Supabase. 'unsafe-inline' stays for scripts
 *    because Next.js inlines its bootstrapping -- nonces would need every page
 *    rendered per request -- so the policy's weight is in the rest: no
 *    plugins, no framing, no posting forms elsewhere, no exfiltration to an
 *    unknown host.
 *  - frame-ancestors / X-Frame-Options: nobody can frame the app (the delete
 *    and household pages could otherwise be click-jacked).
 *  - nosniff, a strict referrer, and no camera, microphone or location.
 *  - HSTS: HTTPS only, for two years.
 */
export type HeaderOptions = { dev: boolean; preview: boolean };

export const contentSecurityPolicy = ({ dev, preview }: HeaderOptions): string => {
  // Vercel's toolbar on preview deployments.
  const vercel = preview ? " https://vercel.live" : "";
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://challenges.cloudflare.com${vercel}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' https://*.supabase.co wss://*.supabase.co https://challenges.cloudflare.com${vercel}${dev ? " ws:" : ""}`,
    `frame-src https://challenges.cloudflare.com${vercel}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ];
  if (!dev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
};

export const securityHeaders = (options: HeaderOptions): { key: string; value: string }[] => [
  { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  ...(options.dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }]),
];
