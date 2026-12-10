import type { Metadata } from "next";
import "./globals.css";

const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Kids School Progress — mySCS Parent Dashboard",
    template: "%s | Kids School Progress",
  },
  description:
    "One at-a-glance dashboard for parents at Blackbaud mySchoolApp schools: grades, assignments, missing work, attendance, cafeteria charges, and billing for all your kids.",
  keywords: [
    "mySCS",
    "Blackbaud",
    "mySchoolApp",
    "parent portal",
    "grades",
    "school dashboard",
  ],
  authors: [{ name: "Michael Neeley" }],
  openGraph: {
    type: "website",
    url: siteUrl,
    siteName: "Kids School Progress",
    title: "Kids School Progress — mySCS Parent Dashboard",
    description:
      "Grades, assignments, attendance, cafeteria charges, and billing for your kids, in one place. Sign in with your mySCS parent account.",
  },
  twitter: {
    card: "summary_large_image",
    title: "Kids School Progress — mySCS Parent Dashboard",
    description:
      "Grades, assignments, attendance, cafeteria charges, and billing for your kids, in one place.",
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: "/favicon.svg",
  },
};

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Kids School Progress",
  applicationCategory: "EducationalApplication",
  operatingSystem: "Web",
  description:
    "A parent dashboard for Blackbaud mySchoolApp (mySCS) schools: grades, assignments, attendance, cafeteria charges, and billing for your kids.",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "USD",
  },
  author: {
    "@type": "Person",
    name: "Michael Neeley",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
