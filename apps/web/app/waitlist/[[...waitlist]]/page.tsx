import { Waitlist } from "@clerk/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { AppearanceControl } from "@/components/ui/theme-provider";
import { AtelierAuthFrame } from "@/features/auth/atelier-auth-frame";
import { isAtelierEnabled } from "@/lib/atelier-flag";

export const metadata: Metadata = { title: "Request access · ScentIQ" };

/**
 * New visitors ask to join here. Clerk holds each request until the owner
 * approves it, then emails a link to `/sign-up`. Nothing is created in
 * ScentIQ for someone who has not been approved.
 */
export default function WaitlistPage() {
  if (isAtelierEnabled()) return <AtelierAuthFrame mode="waitlist"><Waitlist /></AtelierAuthFrame>;
  return (
    <main className="auth-page">
      <nav className="auth-nav" aria-label="Account navigation"><Link href="/" className="brand"><span className="brand__mark" aria-hidden="true" />ScentIQ</Link><AppearanceControl /></nav>
      <div><div className="auth-welcome"><p className="eyebrow">Private beta</p><h1>Request access.</h1><p className="muted">New members are approved one at a time.</p></div><Waitlist /></div>
    </main>
  );
}
