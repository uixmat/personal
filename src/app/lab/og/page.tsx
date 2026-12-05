import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OgLab } from "@/components/transmission/og-lab";

export const metadata: Metadata = { title: "OG lab", robots: { index: false } };

/** Dev-only generator for OG images and the og:video. */
export default function OgLabPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <OgLab />;
}
