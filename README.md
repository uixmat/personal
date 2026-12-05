# uixmat.dev

Matt Litherland's personal site: a transmission. Particles and type on a black sky, a little static, and Elin Piel's "Fragments" underneath. Next.js 16, Tailwind v4, three.js and Motion. The direction and its rules live in [`DESIGN.md`](DESIGN.md).

## Develop

```bash
CENTRAL_LICENSE_KEY=… bun install   # Central Icons is a licensed package
bun run dev
bun run check                        # Ultracite (Biome)
```

`ANTHROPIC_API_KEY` in `.env.local` powers Describe (`src/app/api/describe`).

## Stations

Each station has a URL; arrow keys, swipes and the nav tune between them, and back/forward retune.

| Path | Station |
| --- | --- |
| `/` | Home: the intro, then a scroll journey through depth (portrait, Cal.com, Bklit UI, Vihren, X) |
| `/grid` | Müller-Brockmann's line, assembled by a slow cursor |
| `/describe` | Describe a problem; Claude Haiku answers with a better description of it |
| `/vihren` | From orbit onto Pirin, then last winter's snowfall at Bansko as a particle chart |

The particle field lives in `src/app/(transmission)/layout.tsx` so it survives station changes; the pages only supply metadata.

## Assets

```bash
bun scripts/build-data.mjs                                    # Bansko snowfall → src/data
bun scripts/build-geo.mjs                                     # Europe outlines + Pirin heightmap → public/geo
node scripts/build-portrait.mjs in.rgb 220 public/portrait.f32 # photo (raw rgb24, N×N) → point cloud
```

Open Graph images and the looping og:video come from the dev-only lab at `/lab/og`: click the canvas for a new seed, tune the knobs, then save a PNG to `public/og/` or record `public/og/transmission.mp4` (rendered offline, frame by frame, then stitched into a seamless loop with ffmpeg).

Sounds are from Epidemic Sound, in `public/audio/`, and are mapped in `src/components/transmission/audio.ts`.
