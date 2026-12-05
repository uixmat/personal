import { Transmission } from "@/components/transmission/transmission";

/**
 * The transmission lives in the layout so the particle field survives
 * station changes; each station's page only supplies its URL and metadata.
 */
export default function TransmissionLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <Transmission />
      {children}
    </>
  );
}
