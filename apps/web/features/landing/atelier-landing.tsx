import { SignedIn, SignedOut } from "@clerk/nextjs";
import Link from "next/link";

import { Button } from "@/components/atelier";
import { GlintField } from "@/components/atmosphere/glint-field";
import { MistCanvas } from "@/components/atmosphere/mist-canvas";
import { CATALOG_ATTRIBUTION } from "@/lib/attribution";

import { Audience } from "./audience";
import styles from "./landing.module.css";
import { LiveDemo } from "./live-demo";
import { ScentinelDemo } from "./scentinel-demo";
import { ShelfScene } from "./shelf-scene";

const chapters = [
  {
    title: "Catalog",
    screen: "collection",
    alt: "The Collection page: twelve bottles in a grid, each on a plate tinted with its scent family.",
    body: "Every bottle, decant and sample in one place. Search for a fragrance and its notes, accords and perfumers come with it. Yours alone, or something a friend mixed? Add it with your own photo.",
  },
  {
    title: "Plan",
    screen: "week",
    alt: "The Week page: a fragrance planned for each day beside the forecast and calendar events.",
    body: "A week of picks, matched to the forecast and what is on your calendar. Connect Google or Outlook, or skip it and plan by weather alone. Swap anything you like.",
  },
  {
    title: "Monitor",
    screen: "taste",
    alt: "The Your taste page: accord mix, most worn bottles, and bottles that have not been worn lately.",
    body: "What you reach for, what gathers dust, what each wear has cost you, and which two bottles are secretly the same. A few logged wears and the picture starts to form.",
  },
] as const;

const extras = [
  { title: "Blend", screen: "blend", alt: "The Blend studio: a glass bottle filling with two fragrances.", body: "Pour two or three of your own bottles together, see where they meet, and save the ones worth repeating." },
  { title: "Discover", screen: "discover", alt: "The Discover page: suggested fragrances with a reason for each.", body: "Find what your shelf is missing, not more of what it already has." },
] as const;

/** A way to ask for access for visitors, a way back in for members. */
function PrimaryAction() {
  return (
    <>
      <SignedIn><Button asChild className={styles.primary}><Link href="/dashboard">Open ScentIQ</Link></Button></SignedIn>
      <SignedOut><Button asChild className={styles.primary}><Link href="/waitlist">Request access</Link></Button></SignedOut>
    </>
  );
}

/** A captured app screen, in the visitor's appearance. Below `tallBelow` px it shows the phone layout. */
function Screen({ name, alt, tallBelow = 600 }: { name: string; alt: string; tallBelow?: number }) {
  return (
    <div className={styles.screen} data-glint>
      {(["light", "dark"] as const).map((theme) => (
        // Both appearances ship; CSS shows one, and lazy loading skips the hidden one.
        <picture key={theme} data-appearance={theme}>
          <source media={`(max-width: ${tallBelow - 1}px)`} srcSet={`/landing/screen-${name}-${theme}-phone.webp`} width={780} height={1080} />
          <img src={`/landing/screen-${name}-${theme}.webp`} alt={alt} width={1600} height={1040} loading="lazy" decoding="async" />
        </picture>
      ))}
    </div>
  );
}

/** Public landing page for the Atelier interface (flag on). */
export function AtelierLanding() {
  return (
    <main className={styles.landing}>
      <GlintField />
      <div className={styles.hero} data-theme="dark">
        <ShelfScene />
        <header className={styles.nav}>
          <Link href="/" className={styles.wordmark}><span className="brand__mark" aria-hidden="true" />ScentIQ</Link>
          <nav className={styles.navLinks} aria-label="On this page">
            <a href="#demo">Demo</a>
            <a href="#features">What it does</a>
            <a href="#scentinel">Scentinel</a>
          </nav>
          <SignedIn><Button asChild variant="outline" size="sm"><Link href="/dashboard">Open ScentIQ</Link></Button></SignedIn>
          <SignedOut><Button asChild variant="outline" size="sm"><Link href="/sign-in">Sign in</Link></Button></SignedOut>
        </header>
        <section className={styles.heroCopy} aria-labelledby="landing-title">
          <h1 id="landing-title">Every bottle has its day.</h1>
          <p>ScentIQ is your scentral intelligence hub where you can catalog, plan, and monitor your fragrance collection.</p>
          <div className={styles.actions}>
            <PrimaryAction />
            <Button asChild variant="text"><a href="#demo">Try the demo</a></Button>
          </div>
        </section>
      </div>

      <section id="demo" className={styles.section} aria-labelledby="demo-title">
        <div className={styles.lead}>
          <h2 id="demo-title">Tell it about your day.</h2>
          <p>Change the weather or the plan and see what comes off the shelf. This is a sample collection of twelve real fragrances, with their real notes and community votes.</p>
        </div>
        <LiveDemo />
        <p className={styles.fine}>The demo uses a simplified version of ScentIQ&rsquo;s scoring and an invented wear history. It runs in your browser and saves nothing.</p>
      </section>

      <section id="features" className={styles.chapters} aria-label="What ScentIQ does">
        {chapters.map(({ title, screen, alt, body }) => (
          <article key={title} className={styles.chapter}>
            <div className={styles.chapterCopy}>
              <h2>{title}</h2>
              <p>{body}</p>
            </div>
            <Screen name={screen} alt={alt} />
          </article>
        ))}
        <div className={styles.extras}>
          {extras.map(({ title, screen, alt, body }) => (
            <article key={title}>
              <Screen name={screen} alt={alt} tallBelow={1100} />
              <h3>{title}</h3>
              <p>{body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="audience-title">
        <h2 id="audience-title" className={styles.audienceTitle}>Made for people who smell good on purpose.</h2>
        <Audience />
      </section>

      <section id="scentinel" className={styles.scentinel} data-theme="dark" aria-labelledby="scentinel-title">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative, art-directed background */}
        <img className={styles.scentinelImage} src="/landing/scentinel.webp" alt="" loading="lazy" decoding="async" />
        <MistCanvas color="#e8a765" strength={0.55} source={[0.27, 0.35]} />
        <div className={styles.scentinelInner}>
          <div className={styles.scentinelCopy}>
            <h2 id="scentinel-title">Meet Scentinel.</h2>
            <p>The AI that keeps watch over your shelf. Ask it a question in plain words and it looks at what you own, what you have worn, the forecast and your week before it answers.</p>
            <ul>
              <li><b>It checks first.</b> Every answer starts from your own collection and the catalog, not a guess.</li>
              <li><b>It only advises.</b> Scentinel can&rsquo;t log a wear, change your shelf or buy anything.</li>
              <li><b>You decide what it reads.</b> Reading event titles is off until you turn it on.</li>
            </ul>
          </div>
          <ScentinelDemo />
        </div>
      </section>

      <section className={styles.closing} data-theme="dark" aria-labelledby="closing-title">
        <picture>
          <source media="(max-width: 699px)" srcSet="/landing/hero-phone-lit.webp" />
          <img src="/landing/hero-lit.webp" alt="" loading="lazy" decoding="async" />
        </picture>
        <div>
          <h2 id="closing-title"><span>Put the whole shelf to work.</span> <span>It just makes scents.</span></h2>
          <PrimaryAction />
        </div>
      </section>

      <footer className={styles.footer}>
        <span className={styles.wordmark}><span className="brand__mark" aria-hidden="true" />ScentIQ</span>
        <p>{CATALOG_ATTRIBUTION} Fragrance and house names belong to their owners, who are not affiliated with ScentIQ. The bottles shown on this page are original illustrations, not the houses&rsquo; packaging. Bottles inside the app may be ScentIQ&rsquo;s own models of real ones.</p>
        <SignedOut><Link href="/sign-in">Sign in</Link></SignedOut>
      </footer>
    </main>
  );
}
