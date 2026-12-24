import { SignedIn, SignedOut } from "@clerk/nextjs";
import { ArrowRight, BarChart3, Beaker, CalendarDays, CloudSun, Compass, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { AppearanceControl } from "@/components/ui/theme-provider";
import { AtelierLanding } from "@/features/landing/atelier-landing";
import { isAtelierEnabled } from "@/lib/atelier-flag";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/** The share image needs an absolute address, which is only known at run time. */
export function generateMetadata(): Metadata {
  const title = "ScentIQ: know what to wear from the bottles you own";
  const description = "Catalog, plan and monitor your fragrance collection. ScentIQ picks a scent for your weather, your calendar and your taste.";
  const origin = process.env["PUBLIC_APP_URL"];
  return {
    ...(origin && URL.canParse(origin) ? { metadataBase: new URL(origin) } : {}),
    title,
    description,
    openGraph: { title, description, type: "website", siteName: "ScentIQ", images: [{ url: "/landing/share.png", width: 1200, height: 630, alt: "Five perfume bottles on a dark shelf, one of them lit." }] },
    twitter: { card: "summary_large_image", title, description, images: ["/landing/share.png"] },
  };
}

const features = [
  [Sparkles, "Collection", "One considered view of every bottle, decant, and sample."],
  [CloudSun, "Weather-aware", "Match projection and character to the forecast."],
  [CalendarDays, "Event-aware", "Move from a workday to dinner without guessing."],
  [BarChart3, "Insights", "See what earns wear, what overlaps, and what is missing."],
  [Beaker, "Layering Lab", "Explore thoughtful pairs from the scents you own."],
  [Compass, "Discover", "Find additions that expand rather than repeat."],
] as const;

export default function Home() {
  if (isAtelierEnabled()) return <AtelierLanding />;
  return (
    <main className="landing">
      <nav className="landing-nav container" aria-label="Marketing navigation">
        <Link href="/" className="brand"><span className="brand__mark" aria-hidden="true" /><span>ScentIQ</span></Link>
        <AppearanceControl />
        <SignedIn><Button asChild size="sm"><Link href="/dashboard">Open ScentIQ <ArrowRight size={16} /></Link></Button></SignedIn>
        <SignedOut><Button asChild size="sm"><Link href="/sign-in">Sign in <ArrowRight size={16} /></Link></Button></SignedOut>
      </nav>
      <section className="hero container">
        <div className="hero__copy">
          <Badge>Personal fragrance intelligence</Badge>
          <h1 className="serif">ScentIQ</h1>
          <p className="hero__lede">Your life already has a rhythm. Wear a fragrance that belongs in it.</p>
          <p className="muted">ScentIQ considers your collection, the weather, and what is next—then offers a clear, personal recommendation.</p>
          <div className="cluster"><SignedIn><Button asChild><Link href="/dashboard">Open ScentIQ <ArrowRight size={17} /></Link></Button></SignedIn><SignedOut><Button asChild><Link href="/sign-in">Sign in <ArrowRight size={17} /></Link></Button></SignedOut><Button asChild variant="ghost"><Link href="#how-it-works">See how it works</Link></Button></div>
        </div>
        <div className="hero__preview" aria-label="Today recommendation preview">
          <div className="preview-top"><span>Static product example</span><Badge>Source-backed catalog</Badge></div>
          <div className="bottle-art" style={{ "--bottle-tone": "#7b513d" } as React.CSSProperties}><span>Tom Ford</span><strong>Tobacco Vanille</strong></div>
          <p className="eyebrow">Clearly labelled example</p>
          <h2 className="serif">Tobacco Vanille</h2>
          <p>A real catalog listing shown without making an authenticated request.</p>
          <div className="preview-reasons"><span>Collection-aware in the signed-in app</span><span>Unknown data stays unknown</span></div>
        </div>
      </section>
      <section className="value-strip"><div className="container"><strong>Collection + schedule + weather</strong><span>→</span><em>What should I wear?</em></div></section>
      <section className="landing-section container">
        <p className="eyebrow">A wardrobe that thinks ahead</p>
        <h2 className="serif">Less scrolling. Better choices.</h2>
        <div className="feature-grid">{features.map(([Icon, title, copy]) => <article key={title}><Icon size={22} /><h3>{title}</h3><p>{copy}</p></article>)}</div>
      </section>
      <section id="how-it-works" className="landing-section landing-how"><div className="container"><p className="eyebrow">How it works</p><h2 className="serif">Your taste becomes useful context.</h2><ol><li><span>01</span><strong>Add your collection</strong><p>Bottles, decants, samples, and ratings.</p></li><li><span>02</span><strong>Set the scene</strong><p>Connect Google or Outlook and save your location for live weather and calendar context.</p></li><li><span>03</span><strong>Choose with confidence</strong><p>Wear, log, and let future recommendations improve.</p></li></ol></div></section>
      <footer className="landing-footer container"><span className="serif">ScentIQ</span><span>Public product example · No account data loaded</span></footer>
    </main>
  );
}
