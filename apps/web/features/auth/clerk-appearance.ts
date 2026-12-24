import styles from "./auth.module.css";

/** Only the form pages: they bring their own heading and card, which Clerk's other windows do not have. */
const formPage = {
  elements: {
    rootBox: styles.clerkRoot,
    cardBox: styles.clerkRoot,
    card: styles.clerkCard,
    header: styles.clerkHeader,
    headerTitle: styles.clerkTitle,
    footer: styles.clerkFooter,
  },
};

/**
 * Clerk appearance for the Atelier interface. Colors reference the Atelier
 * tokens so the hosted form follows the page's theme. Applied in the root
 * layout only when the Atelier flag is on.
 */
export const atelierClerkAppearance = {
  layout: {
    socialButtonsPlacement: "top" as const,
    socialButtonsVariant: "blockButton" as const,
  },
  variables: {
    colorPrimary: "var(--action)",
    colorTextOnPrimaryBackground: "var(--on-action)",
    colorBackground: "var(--surface)",
    colorText: "var(--ink)",
    colorTextSecondary: "var(--ink-muted)",
    colorInputBackground: "var(--surface-sunken)",
    colorInputText: "var(--ink)",
    colorNeutral: "var(--ink)",
    colorDanger: "var(--danger)",
    colorSuccess: "var(--success)",
    borderRadius: "0.875rem",
    fontFamily: "var(--font-sans)",
  },
  elements: {
    formButtonPrimary: styles.clerkPrimary,
    socialButtonsBlockButton: styles.clerkSocial,
    socialButtonsProviderIcon__apple: styles.clerkAppleIcon,
    formFieldLabel: styles.clerkLabel,
    formFieldInput: styles.clerkInput,
    formFieldErrorText: styles.clerkError,
    otpCodeFieldInput: styles.clerkCode,
    dividerLine: styles.clerkDivider,
    footerActionLink: styles.clerkLink,
  },
  signIn: formPage,
  signUp: formPage,
  waitlist: formPage,
};
