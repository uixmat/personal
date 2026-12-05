import type { Station } from "./content";

export type StationId = Station["id"];

export function pathFor(id: StationId) {
  return id === "home" ? "/" : `/${id}`;
}

export function stationFromPath(pathname: string): StationId {
  const rest = pathname.replace(/^\/|\/$/gu, "");
  return stationFromSegments(rest ? rest.split("/") : undefined) ?? "home";
}

export function stationFromSegments(
  segments: string[] | undefined
): StationId | null {
  if (!segments || segments.length === 0) {
    return "home";
  }
  if (
    segments.length === 1 &&
    ["grid", "describe", "vihren"].includes(segments[0])
  ) {
    return segments[0] as StationId;
  }
  return null;
}

export const STATION_META: Record<
  StationId,
  {
    alt: string;
    description: string;
    ogTitle: string;
    path: string;
    title: string | { absolute: string };
  }
> = {
  home: {
    title: {
      absolute: "Matt Litherland — design engineer, Head of Product at Cal.com",
    },
    ogTitle: "Matt Litherland",
    description:
      "A transmission from Matt Litherland: design engineer, Head of Product at Cal.com, author of Bklit UI. Particles, type and a little static.",
    alt: "“I’m Matt.” in particles over the Pirin ridge at night.",
    path: pathFor("home"),
  },
  grid: {
    title: "Grid",
    ogTitle: "Grid — Matt Litherland",
    description:
      "Move slowly and the particles lock to a grid until Josef Müller-Brockmann’s line comes into focus.",
    alt: "A dot-matrix quote by Josef Müller-Brockmann assembled from glowing particles.",
    path: pathFor("grid"),
  },
  describe: {
    title: "Describe",
    ogTitle: "Describe — Matt Litherland",
    description:
      "Describe a problem and send it into the dark. What comes back describes it better. After Karl Gerstner.",
    alt: "A visitor’s problem drifting away as particles toward a quote by Karl Gerstner.",
    path: pathFor("describe"),
  },
  vihren: {
    title: "Vihren",
    ogTitle: "Vihren — Matt Litherland",
    description:
      "Fall from orbit onto Vihren, 2914 m, the summit of Pirin, then into last winter’s snowfall at Bansko.",
    alt: "The Pirin range in particles at night, with Vihren labelled at 2914 m.",
    path: pathFor("vihren"),
  },
};
