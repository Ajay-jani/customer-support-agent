"use client";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { useEffect } from "react";

/** The support chat. Add <SupportChat /> once, in app/layout.tsx. Without an address it shows nothing. */
export function SupportChat() {
  const agent = process.env.NEXT_PUBLIC_SUPPORT_AGENT_URL;
  const router = useRouter();
  useEffect(() => {
    // Links in the chat open like every other link on the site: without reloading, so the chat stays where it is.
    const open = (e: Event) => { e.preventDefault(); router.push((e as CustomEvent<{ url: string }>).detail.url); };
    addEventListener("support-agent:navigate", open);
    return () => removeEventListener("support-agent:navigate", open);
  }, [router]);
  return agent ? <Script src={`${agent.replace(/\/$/, "")}/widget.js`} strategy="afterInteractive" /> : null;
}
