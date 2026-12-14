/**
 * The site's public address, for link previews (Open Graph) and anything that needs an absolute URL.
 * NEXT_PUBLIC_SITE_URL wins (set it when a custom domain is added); on Vercel the production domain
 * is provided automatically; locally, localhost.
 */
export function siteUrl(): URL {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return new URL(explicit);
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return new URL(`https://${vercel}`);
  return new URL(`http://localhost:${process.env.PORT ?? 3000}`);
}
