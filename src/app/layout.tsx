import { GeistMono } from "geist/font/mono";
import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { site } from "@/lib/site";

/** Cal Sans v2 (OFL, cal.com/font): one variable file, 400–700. */
const calSans = localFont({
  src: "./fonts/CalSansVF.woff2",
  variable: "--font-cal-sans",
  weight: "400 700",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://uixmat.dev"),
  title: {
    default: "Matt Litherland — design engineer, Head of Product at Cal.com",
    template: "%s — Matt Litherland",
  },
  description: site.description,
  keywords: [...site.keywords],
  authors: [{ name: site.name, url: site.url }],
  openGraph: {
    type: "profile",
    siteName: site.name,
    url: site.url,
    images: [
      {
        url: "/og/home.png",
        width: 1200,
        height: 630,
        alt: "“I’m Matt.” in particles over the Pirin ridge at night.",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    creator: "@uixmat",
    images: ["/og/home.png"],
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html className={`${calSans.variable} ${GeistMono.variable}`} lang="en">
      <body className="min-h-dvh text-[oklch(0.96_0_0)]">{children}</body>
    </html>
  );
}
