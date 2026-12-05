import { existsSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  STATION_META,
  stationFromSegments,
} from "@/components/transmission/routes";
import { homeJsonLd, jsonLdScript } from "@/lib/json-ld";
import { site } from "@/lib/site";

export function generateStaticParams() {
  return [
    { station: [] },
    { station: ["grid"] },
    { station: ["describe"] },
    { station: ["vihren"] },
  ];
}

export async function generateMetadata({
  params,
}: PageProps<"/[[...station]]">): Promise<Metadata> {
  const { station } = await params;
  const id = stationFromSegments(station);
  if (!id) {
    return {};
  }
  const meta = STATION_META[id];
  const image = {
    url: `/og/${id}.png`,
    width: 1200,
    height: 630,
    alt: meta.alt,
  };
  return {
    title: meta.title,
    description: meta.description,
    alternates: {
      canonical: meta.path,
      types:
        id === "home"
          ? {
              "application/rss+xml": "/writing/rss.xml",
              "text/markdown": "/index.md",
            }
          : undefined,
    },
    openGraph: {
      type: "website",
      title: meta.ogTitle,
      description: meta.description,
      url: meta.path,
      images: [image],
      // Recorded in /lab/og; only advertised once it exists.
      videos: existsSync(path.join(process.cwd(), "public/og/transmission.mp4"))
        ? [
            {
              url: `${site.url}/og/transmission.mp4`,
              secureUrl: `${site.url}/og/transmission.mp4`,
              width: 1200,
              height: 630,
              type: "video/mp4",
            },
          ]
        : undefined,
    },
    twitter: {
      card: "summary_large_image",
      title: meta.ogTitle,
      description: meta.description,
      images: [image],
    },
  };
}

/**
 * Renders no visible UI: the transmission in the layout reads the URL itself.
 * Home keeps the structured data the old homepage carried.
 */
export default async function StationPage({
  params,
}: PageProps<"/[[...station]]">) {
  const { station } = await params;
  const id = stationFromSegments(station);
  if (!id) {
    notFound();
  }
  return id === "home" ? (
    <script
      // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD, escaped by jsonLdScript
      dangerouslySetInnerHTML={{ __html: jsonLdScript(homeJsonLd()) }}
      type="application/ld+json"
    />
  ) : null;
}
