import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { ThemeProvider } from "@/components/ui/theme-provider";
import { themeInitScript, type ThemePreference } from "@/lib/theme";

import { RemoteImagesProvider } from "@/components/catalog-image";
import { BottleReplicasProvider } from "@/components/bottle-replicas";
import { replicasEnabled } from "@/lib/bottle-replicas";
import { MotionProvider } from "@/components/ui/motion-provider";
import { isAtelierEnabled } from "@/lib/atelier-flag";
import { EFFECTS_COOKIE, effectsReducedFromCookie } from "@/lib/effects";
import localFont from "next/font/local";
import { atelierClerkAppearance } from "@/features/auth/clerk-appearance";

import "./globals.css";

// Atelier type faces, both variable, served from here so that a build never depends on Google Fonts.
// Fraunces keeps its optical size axis. The extended files hold accented letters beyond Western
// Europe's and are only fetched by a page that shows one, so they come first and are not preloaded.
// The ranges are the ones the files were cut to. next/font needs every value written out here.
// The stand-ins shown while these load are in atelier.css, sized for how the faces are really set.
const fraunces = localFont({
  src: "./fonts/fraunces-latin.woff2", weight: "100 900", style: "normal", display: "swap", variable: "--font-fraunces", adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});
const frauncesExtended = localFont({
  src: "./fonts/fraunces-latin-ext.woff2", weight: "100 900", style: "normal", display: "swap", variable: "--font-fraunces-extended", adjustFontFallback: false, preload: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
});
const figtree = localFont({
  src: "./fonts/figtree-latin.woff2", weight: "300 900", style: "normal", display: "swap", variable: "--font-figtree", adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD" }],
});
const figtreeExtended = localFont({
  src: "./fonts/figtree-latin-ext.woff2", weight: "300 900", style: "normal", display: "swap", variable: "--font-figtree-extended", adjustFontFallback: false, preload: false,
  declarations: [{ prop: "unicode-range", value: "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF" }],
});

export const metadata: Metadata = {
  title: "ScentIQ",
  description: "Personal fragrance intelligence for every day and occasion.",
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  const cookieStore = await cookies();
  const savedTheme = cookieStore.get("scentiq-theme")?.value;
  const preference:ThemePreference = savedTheme === "light" || savedTheme === "dark" ? savedTheme : "system";
  // Bracket notation keeps this a runtime lookup in the standalone server, so
  // operators can disable hotlinks with configuration rather than a new image.
  const remoteImagesEnabled = process.env["NEXT_PUBLIC_CATALOG_REMOTE_IMAGES"] !== "false";
  const atelier = isAtelierEnabled();
  // "Reduce effects" (Settings, Appearance) only applies to the Atelier interface.
  const reduceEffects = atelier && effectsReducedFromCookie(cookieStore.get(EFFECTS_COOKIE)?.value);
  return (
      <html lang="en" data-scroll-behavior="smooth" data-theme={preference === "system" ? undefined : preference} data-atelier={atelier ? "true" : undefined} data-effects={reduceEffects ? "reduced" : undefined} className={atelier ? [fraunces, frauncesExtended, figtree, figtreeExtended].map((font) => font.variable).join(" ") : undefined} suppressHydrationWarning>
        <head><script dangerouslySetInnerHTML={{__html:themeInitScript}} /></head>
        <body>
          <ThemeProvider initialPreference={preference}><ClerkProvider appearance={atelier ? atelierClerkAppearance : {variables:{colorPrimary:"var(--primary)",colorBackground:"var(--surface)",colorText:"var(--foreground)",colorTextSecondary:"var(--muted-foreground)",colorInputBackground:"var(--surface-elevated)",colorInputText:"var(--foreground)",colorNeutral:"var(--foreground)",borderRadius:"1rem",fontFamily:"-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"},elements:{card:"auth-card",footer:"auth-footer",formButtonPrimary:"auth-primary",socialButtonsBlockButton:"auth-social"}}}>
          <MotionProvider atelier={atelier} reduceEffects={reduceEffects}><RemoteImagesProvider enabled={remoteImagesEnabled}><BottleReplicasProvider enabled={replicasEnabled()}>{children}</BottleReplicasProvider></RemoteImagesProvider></MotionProvider>
          </ClerkProvider></ThemeProvider>
        </body>
      </html>
  );
}
