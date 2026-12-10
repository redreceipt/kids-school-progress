import type { MetadataRoute } from "next";

/**
 * robots.txt: crawlers may read the landing and sign-in pages only.
 * The dashboard and all API routes are disallowed, and the dashboard
 * additionally carries no-index metadata.
 */
export default function robots(): MetadataRoute.Robots {
  const base =
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/login"],
        disallow: ["/dashboard", "/api/"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
