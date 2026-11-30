# Figma → code rules

How to turn a Figma design (via the Figma MCP) into Guigere code. Figma output such as
`get_design_context` is a **reference**: rebuild it from our tokens and components and never paste
its raw hex, px values or absolute positions. Token values and layout rules are in `docs/ui.md`;
this page maps Figma concepts onto the code.

## 1. Tokens

- **One source:** the `@theme` block in `src/app/globals.css` (Tailwind 4, CSS-first, no
  `tailwind.config`). Tailwind turns each variable into utilities. Nothing transforms tokens, and
  there is no JSON token file or Style Dictionary.
- Naming: `--color-*` gives `bg-*/text-*/border-*`, `--radius-*` gives `rounded-*`, `--text-*`
  gives `text-*` (with line height), and `--shadow-*` gives `shadow-*`.

| Figma value                              | Use                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Page grey `#F5F4F2` / white / near-black | `bg-canvas` / `bg-bg` / `text-ink` (`ink-2`, `ink-3` for secondary/disabled)                                |
| Borders / soft fills                     | `border-line` / `bg-fill`                                                                                   |
| Orange fill (buttons, progress)          | `bg-brand`                                                                                                  |
| Orange text (prices, links)              | `text-brand-ink` on `bg-brand-bg` for tags                                                                  |
| Status (held / warn / danger / eta)      | `text-held bg-held-bg` … colours mean status only                                                           |
| Map colours                              | `map-pin`, `map-busy`, `map-control`, `map-ground`, `route`                                                 |
| Radius 14 / 16 / 20 / 28 / pill          | `rounded-input` / `rounded-cta` / `rounded-card` (`rounded-tile`) / `rounded-sheet` / `rounded-full`        |
| Font sizes 11…52                         | `text-tiny caption meta small body lead title title-lg heading headline display-sm display display-lg hero` |
| Shadows                                  | `shadow-card` (plain cards), `shadow-float` (floating only)                                                 |

**Snap to the nearest token.** If a Figma value matches no token (for example 17 px text or a new
grey), use the nearest token. If the design really needs a new value, add it to `@theme` and
`docs/ui.md` first. `src/lib/__tests__/design-tokens.test.ts` fails on `text-[Npx]`,
`rounded-[Npx]`, raw `#hex` in classes and Tailwind's `text-sm/xs/lg`.

```tsx
// ✗ Figma export
<div className="bg-[#FFFFFF] rounded-[20px] p-[16px] text-[15px] text-[#57534E]">
// ✓ Guigere
<Card className="p-4 text-body text-ink-2">
```

Spacing uses Tailwind's 4 px scale plus the named gaps in `space` (`src/components/ui.tsx`):
`space.page` (32/56), `space.blocks` (24/32), `space.section` (16/24) and `space.group` (12). Side
padding is 20 px (`px-5`), and cards inset 16 px (`p-4`).

## 2. Components

- **Location:** `src/components/`, one kebab-case file per concern, with named exports in
  PascalCase. Primitives live in `src/components/ui.tsx`: `btn.*` class strings, `field`,
  `fieldLabel`, `Card`, `Note`, `HeldBadge`, `Avatar`, `FlowHeader`, `PrimaryBar`, `Skeleton`,
  `EmptyState`, `SectionHeader`, `LinkRow`, `SegmentedLinks`, `chipClass()`, `Wide`, `space`,
  `hero` and `pageTitle`.
- **Patterns:** a style used by many elements is an exported class string (`btn.primary`, `field`).
  A structure is a small function component that takes `className`. There's no cva, CSS-in-JS or
  headless UI kit.
- Detail screens use `src/components/detail.tsx` (`MapHero`, `DetailTitle`, `DetailSection`,
  `DetailRows`, `RouteStops`, `AddressBox`). Sheets and dialogs use `src/components/sheet.tsx`
  (`BottomSheet`, `ConfirmSheet`, `SubmitButton`). Service tiles are `service-tile.tsx`, and the
  tab bar is `app-tabs.tsx`.
- **Gallery:** `/dev/components` (`src/app/(app)/dev/components/page.tsx`, dev only) shows each
  component in every state. There's no Storybook. Add any new component there.
- **Map a Figma frame to the existing component first.** Its button becomes `btn.primary` and a
  card becomes `Card`. Build a new component only when nothing fits, and list it in the
  `docs/ui.md` component table.

```tsx
import { btn, Card, space } from "@/components/ui";
<section className={`flex flex-col ${space.group}`}>
  <Card className="p-4">…</Card>
  <button className={btn.primary}>{t("post.submit")}</button>
</section>;
```

## 3. Frameworks

Next.js 16 App Router (read `node_modules/next/dist/docs/` before using its APIs) · React 19 with
the React Compiler (so no hand-written `useMemo`/`useCallback`) · TypeScript · Tailwind 4 via
`@tailwindcss/turbopack` · Turbopack bundler · Supabase · MapLibre for maps. Server Components
are the default, and `"use client"` is added only for interactivity.

## 4. Assets

- **No static image library.** `public/` holds only the service worker (`sw.js`), the MapLibre worker
  (`public/vendor/`, copied on `postinstall`) and Next's default SVGs. App icons are generated
  in code (`src/app/icon.tsx`, `apple-icon.tsx`, `manifest.ts`).
- User photos (proofs, chat, documents, covers) go to **Supabase Storage** and are shown through
  signed URLs with a plain `<img>`, not `next/image`. They're compressed in the browser first
  (`src/lib/image-client.ts`: longest side ≤ 1600 px, JPEG).
- Hosting is on Vercel's CDN, with no separate image CDN.
- **Figma illustrations, logos and stock photos are not imported.** The UI uses no illustrations
  (`docs/ui.md`), and borrowed references give layout only, never artwork. Ask the owner before
  adding a raster asset.

## 5. Icons

- **Lucide only** (`lucide-react`), stroke 2, 16–22 px. There's no icon folder or SVG sprite.
  **Never emoji** in UI.
- Import by Lucide's PascalCase name. When an icon sits next to text, use `<Ico as={Phone} />`
  (`src/components/icon.tsx`, `aria-hidden`, aligned to the text). Standalone:
  `<Phone aria-hidden size={20} strokeWidth={2} />`.
- Category icons come only from `CATEGORY_LUCIDE` and `<CategoryIcon id="shop" tile />`
  (`src/components/category-icon.tsx`).
- A Figma icon maps to the nearest Lucide icon by meaning. Its exported SVG isn't pasted.

## 6. Styling

- Tailwind utility classes only, with no CSS Modules or styled-components. Global CSS
  (`src/app/globals.css`) holds only tokens, base styles (Onest font, focus ring, `fieldset`
  fix), `.press`, `.tabular-nums`, dialog/sheet animation and MapLibre/map-pin styles.
- Font: Onest through `next/font` (`src/app/layout.tsx`, includes `cyrillic-ext` for Ө/Ү), as
  `var(--font-onest)`.
- **Mobile-first:** unprefixed classes are the phone layout and `md:` is desktop (e.g. `gap-8
md:gap-14`). `Wide` breaks a page out to the 69 rem desktop width. The screen must work at 320 px
  and with 130 % text. Touch targets are ≥ 48 px and the CTA is 56 px. Respect
  `prefers-reduced-motion`.
- A Figma design usually comes at one width. If there's no desktop frame, apply the `docs/ui.md`
  desktop rules (hero, grids, one left edge).

## 7. Project structure

```
src/app/(app)/        signed-in app: (tabs)/ home·tasks·jobs·earnings·profile, post/, tasks/[id]/,
                      jobs/, chat/, helper/, ops/, dev/components/
src/app/(info)/       public/legal pages · welcome/, login/, onboarding/ · api/ route handlers
src/components/       shared UI (design system)
src/i18n/             en.ts (source of truth), mn.ts — every string: getT() server / useT() client
src/lib/              engine/ (pure deal logic), db/, deals/, payments/, format.ts (fmtMoney)…
reference/*.png       screenshots: open only when building the matching screen
```

A route keeps its server actions (`actions.ts`) and client pieces (`*-flow.tsx`, `*-form.tsx`) next
to `page.tsx`.

## Checklist for a Figma frame

1. Find the `docs/ui.md` layout (Map+Sheet / Form / List / Detail) and the screen spec in
   `docs/screens-*.md`.
2. Reuse components from `src/components/`, and snap every value to a token.
3. Put all text in i18n (`en.ts` + `mn.ts`). Money goes through `fmtMoney`/engine functions, and
   phone numbers are never shown in plain text.
4. Lucide icons only, with one primary CTA and empty, loading and error states.
5. Add it to `/dev/components`, then run the `ui-polish` / `staging-check` skills.
