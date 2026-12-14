import { ImageResponse } from "next/og";
import { MESSAGES, makeT } from "@/i18n";
import { APP_MARK, APP_NAME } from "@/lib/brand";

/**
 * The link preview (Messenger, Viber, Facebook, X…) — polish 2026-12-14 "meta tags + preview image".
 * Generated at build time in the brand colours; the Mongolian line needs a Cyrillic font, so Onest is
 * loaded for exactly these letters, and the picture falls back to the name alone if that fails.
 */
export const alt = APP_NAME;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

async function onest(text: string): Promise<ArrayBuffer | null> {
  try {
    const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Onest:wght@700&text=${encodeURIComponent(text)}`)).text();
    const src = css.match(/src: url\((.+?)\) format\('(?:opentype|truetype)'\)/)?.[1];
    if (!src) return null;
    const res = await fetch(src);
    return res.ok ? await res.arrayBuffer() : null;
  } catch {
    return null;
  }
}

export default async function OpenGraphImage() {
  const t = makeT(MESSAGES.mn);
  const line = t("home.hero");
  const sub = t("common.description");
  const font = await onest(APP_NAME + APP_MARK + line + sub);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 72,
        background: "#f5f4f2",
        color: "#1c1917",
        fontFamily: font ? "Onest" : undefined,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
        <div
          style={{
            width: 96,
            height: 96,
            borderRadius: 24,
            background: "#cf4a0e",
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 60,
            fontWeight: 700,
          }}
        >
          {APP_MARK}
        </div>
        <div style={{ fontSize: 56, fontWeight: 700 }}>{APP_NAME}</div>
      </div>
      {font && (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.1, letterSpacing: -1 }}>{line}</div>
          <div style={{ fontSize: 34, color: "#57534e", lineHeight: 1.35 }}>{sub}</div>
        </div>
      )}
      <div style={{ display: "flex", height: 12, width: 160, borderRadius: 6, background: "#cf4a0e" }} />
    </div>,
    { ...size, fonts: font ? [{ name: "Onest", data: font, weight: 700, style: "normal" }] : undefined },
  );
}
