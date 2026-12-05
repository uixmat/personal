import { site } from "./site";

/** Structured data for the homepage: who Matt is, the site, Bklit UI. */
export function homeJsonLd() {
  const person = {
    "@type": "Person",
    "@id": `${site.url}/#person`,
    name: site.name,
    alternateName: site.handle,
    url: site.url,
    image: `${site.url}/og/home.png`,
    description: site.description,
    jobTitle: "Head of Product",
    worksFor: { "@type": "Organization", name: "Cal.com", url: site.cal },
    address: {
      "@type": "PostalAddress",
      addressLocality: "Veliko Tarnovo",
      addressCountry: "BG",
    },
    knowsAbout: [...site.keywords],
    sameAs: [
      site.github,
      site.x,
      site.linkedin,
      site.instagram,
      site.strava,
      site.bklit,
    ],
  };
  return {
    "@context": "https://schema.org",
    "@graph": [
      person,
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        url: site.url,
        name: site.name,
        description: site.description,
        author: { "@id": person["@id"] },
        inLanguage: "en",
      },
      {
        "@type": "SoftwareSourceCode",
        name: "Bklit UI",
        url: site.bklit,
        codeRepository: "https://github.com/bklit/bklit-ui",
        programmingLanguage: "TypeScript",
        description:
          "Open-source chart and data-viz library for React, built on d3, Motion and Tailwind.",
        author: { "@id": person["@id"] },
      },
    ],
  };
}

/** Serialise JSON-LD for a <script> tag; escapes `<` so it can't close the tag. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</gu, "\\u003c");
}
