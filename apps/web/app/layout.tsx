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
import { Figtree, Fraunces } from "next/font/google";
import { atelierClerkAppearance } from "@/features/auth/clerk-appearance";

import "./globals.css";

// Atelier type faces. Fraunces is the variable cut so its optical size axis
// is available; Figtree loads the three weights the type scale uses.
const fraunces = Fraunces({ subsets: ["latin"], axes: ["opsz"], style: ["normal"], display: "swap", variable: "--font-fraunces" });
const figtree = Figtree({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap", variable: "--font-figtree" });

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
      <html lang="en" data-scroll-behavior="smooth" data-theme={preference === "system" ? undefined : preference} data-atelier={atelier ? "true" : undefined} data-effects={reduceEffects ? "reduced" : undefined} className={atelier ? `${fraunces.variable} ${figtree.variable}` : undefined} suppressHydrationWarning>
        <head><script dangerouslySetInnerHTML={{__html:themeInitScript}} /></head>
        <body>
          <ThemeProvider initialPreference={preference}><ClerkProvider appearance={atelier ? atelierClerkAppearance : {variables:{colorPrimary:"var(--primary)",colorBackground:"var(--surface)",colorText:"var(--foreground)",colorTextSecondary:"var(--muted-foreground)",colorInputBackground:"var(--surface-elevated)",colorInputText:"var(--foreground)",colorNeutral:"var(--foreground)",borderRadius:"1rem",fontFamily:"-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"},elements:{card:"auth-card",footer:"auth-footer",formButtonPrimary:"auth-primary",socialButtonsBlockButton:"auth-social"}}}>
          <MotionProvider atelier={atelier} reduceEffects={reduceEffects}><RemoteImagesProvider enabled={remoteImagesEnabled}><BottleReplicasProvider enabled={replicasEnabled()}>{children}</BottleReplicasProvider></RemoteImagesProvider></MotionProvider>
          </ClerkProvider></ThemeProvider>
        </body>
      </html>
  );
}
