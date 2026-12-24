import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";
import Link from "next/link";
import { AppearanceControl } from "@/components/ui/theme-provider";
import { AtelierAuthFrame } from "@/features/auth/atelier-auth-frame";
import { isAtelierEnabled } from "@/lib/atelier-flag";

export const metadata: Metadata = { title: "Create your account · ScentIQ" };

/**
 * Where approved people create their account, from the link Clerk emails them.
 * Clerk decides who is approved, so this page does not gate anything itself;
 * anyone else is offered the request-access page instead.
 */
export default function SignUpPage() {
  if (isAtelierEnabled()) return <AtelierAuthFrame mode="sign-up"><SignUp /></AtelierAuthFrame>;
  return (
    <main className="auth-page">
      <nav className="auth-nav" aria-label="Account navigation"><Link href="/" className="brand"><span className="brand__mark" aria-hidden="true" />ScentIQ</Link><AppearanceControl /></nav>
      <div><div className="auth-welcome"><p className="eyebrow">Private beta</p><h1>Make room for discovery.</h1><p className="muted">Your collection. Your rhythm. Your ScentIQ.</p></div><SignUp /></div>
    </main>
  );
}
