import Script from "next/script";

/** The support chat. Add <SupportChat /> once, in app/layout.tsx. Without an address it shows nothing. */
export function SupportChat() {
  const agent = process.env.NEXT_PUBLIC_SUPPORT_AGENT_URL;
  return agent ? <Script src={`${agent.replace(/\/$/, "")}/widget.js`} strategy="afterInteractive" /> : null;
}
