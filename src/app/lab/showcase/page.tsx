import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Showcase } from "@/components/transmission/showcase";

export const metadata: Metadata = {
  title: "Showcase lab",
  robots: { index: false },
};

/** Dev-only: a wall of the site's screens in perspective, recorded as video. */
export default function ShowcaseLabPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <Showcase />;
}
