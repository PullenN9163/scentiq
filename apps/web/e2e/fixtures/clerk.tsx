import {atelierClerkAppearance} from "@/features/auth/clerk-appearance";
import type {ReactNode} from "react";
export const useUser = () => ({user:{fullName:"Alex Morgan",primaryEmailAddress:{emailAddress:"alex@example.com"}}});
export const UserButton = () => <button className="avatar" aria-label="Open user menu">AM</button>;
export const SignedIn = ({children}:{children:ReactNode}) => {void children; return null;};
export const SignedOut = ({children}:{children:ReactNode}) => children;
// A stand-in for Clerk's hosted form. The Atelier version wears the real appearance classes.
const look={...atelierClerkAppearance.elements,...atelierClerkAppearance.signIn.elements};
function Form({up=false,request=false}:{up?:boolean;request?:boolean}) {
  if(document.documentElement.dataset.atelier!=="true") return <div className="card auth-card"><div className="card__content"><h2>Sign in to ScentIQ</h2><label className="label" htmlFor="email">Email address</label><input id="email" className="input" type="email"/><button className="button button--primary">Continue</button></div></div>;
  const stack={display:"grid",gap:16} as const;
  return <div className={look.rootBox}><div className={look.card} style={{...stack,gap:24}}>
    {!request&&<><div style={{...stack,gridTemplateColumns:"1fr 1fr",gap:8}}>{["Google","Apple"].map(name=><button key={name} className={look.socialButtonsBlockButton}>{name}</button>)}</div>
    <div style={{display:"flex",alignItems:"center",gap:12}}><span className={look.dividerLine} style={{flex:1,height:1}}/>or<span className={look.dividerLine} style={{flex:1,height:1}}/></div></>}
    <div style={{...stack,gap:8}}><label className={look.formFieldLabel} htmlFor="email">Email address</label><input id="email" className={look.formFieldInput} style={{padding:"0 14px",width:"100%"}} type="email"/></div>
    <button className={look.formButtonPrimary}>Continue</button>
    <div className={look.footer} style={{textAlign:"center"}}>{up?"Already have an account? ":"New to ScentIQ? "}<a className={look.footerActionLink} href={up?"/sign-in":"/sign-up"}>{up?"Sign in":"Sign up"}</a></div>
  </div></div>;
}
export const SignIn = () => <Form/>;
export const SignUp = () => <Form up/>;
// Clerk's request form asks for an email address only.
export const Waitlist = () => <Form up request/>;
export const useClerk = () => ({signOut:async()=>{},openUserProfile:()=>{}});
