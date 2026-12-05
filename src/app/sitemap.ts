import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: site.url, changeFrequency: "weekly", priority: 1 },
    ...["grid", "describe", "vihren"].map((station) => ({
      url: `${site.url}/${station}`,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
  ];
}
