import { siX } from "simple-icons";
import { site } from "@/lib/site";

/** The opening transmission, one particle formation per entry. */
export const INTRO: { blocks: string[]; hold: number; clarity: number }[] = [
  { blocks: ["I'm Matt."], hold: 1.6, clarity: 0.18 },
  {
    blocks: ["Design engineer.", "Head of Product at Cal.com."],
    hold: 2.2,
    clarity: 0.32,
  },
  { blocks: ["You didn't find this place."], hold: 1.6, clarity: 0.5 },
  { blocks: ["You were brought here."], hold: 2, clarity: 1 },
];

export const COORDS = "43.08° n · 25.62° e";

export interface Segment {
  href?: string;
  text: string;
}

export const RESTING: Segment[][] = [
  [
    { text: "Design engineer and Head of Product at " },
    { text: "Cal.com", href: site.cal },
    { text: "." },
  ],
  [
    { text: "I build " },
    { text: "Bklit UI", href: site.bklit },
    {
      text: ", charts for React, and spend my winters in the backcountry of Pirin and my summers on two wheels. Before Cal, ",
    },
    { text: "Prisma", href: "https://www.prisma.io" },
    { text: ". Signals go out on " },
    { text: "X", href: site.x },
    { text: " and " },
    { text: "GitHub", href: site.github },
    { text: "." },
  ],
];

export interface Station {
  freq: number;
  hint: string;
  id: "home" | "grid" | "describe" | "vihren";
  name: string;
}

/** Real radio-astronomy lines: hydrogen, then the hydroxyl family. */
export const STATIONS: Station[] = [
  { id: "home", name: "Hydrogen line", freq: 1420.406, hint: "" },
  {
    id: "grid",
    name: "Grid",
    freq: 1612.231,
    hint: "Move slowly. The grid keeps what you hold still.",
  },
  {
    id: "describe",
    name: "Describe",
    freq: 1665.402,
    hint: "Describe a problem. Send it into the dark.",
  },
  {
    id: "vihren",
    name: "Vihren",
    freq: 1667.359,
    hint: "Pirin after midnight. Move to find the ridge.",
  },
];

export const QUOTES = {
  grid: {
    text: "One must learn how to use the grid; it is an art that requires practice.",
    by: "Josef Müller-Brockmann",
  },
  describe: {
    text: "To describe the problem is part of the solution.",
    by: "Karl Gerstner",
  },
};

/** Scroll travels into depth past these, one per ~1150 px of dolly. */
export const BEATS: {
  caption: string;
  href?: string;
  /** The particle portrait slide. */
  portrait?: boolean;
  /** SVG path in a 24×24 box; drawn instead of the title. */
  icon?: string;
  title: string;
  x: number;
}[] = [
  {
    title: "Matt",
    caption: "Matt Litherland · Veliko Tarnovo, Bulgaria",
    portrait: true,
    x: 0,
  },
  {
    title: "Cal.com",
    caption: "Head of Product. Led Cal.ai, Cal Events, Desktop and Mobile.",
    x: -0.12,
  },
  {
    title: "Bklit UI",
    caption: "Charts for React. Part of the Vercel OSS Program.",
    x: 0.12,
  },
  {
    title: "Vihren 2914",
    caption: "Pirin. Backcountry in winter, trails in summer.",
    x: -0.06,
  },
  {
    title: "X",
    caption: "Signals go out on X · @uixmat",
    href: site.x,
    icon: siX.path,
    x: 0,
  },
];
