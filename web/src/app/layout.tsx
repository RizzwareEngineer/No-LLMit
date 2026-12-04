import type { Metadata, Viewport } from "next";
import "./globals.css";
import { API_URL } from "@/lib/api";
import { PICTURE_SCRIPT } from "@/lib/layout";
import { SIZE_VARS } from "@/lib/sizes";
import { TAGLINE } from "@/lib/copy";
import { TEXT } from "@/lib/tokens";

const title = "No-LLMit";
const description = TAGLINE;

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://no-llmit.com"),
  title,
  description,
  openGraph: { title, description, type: "website", siteName: title },
  twitter: { card: "summary_large_image", title, description },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  colorScheme: "light",
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" style={{ background: '#FFFFFF', ...SIZE_VARS }} suppressHydrationWarning>
      <head><link rel="preconnect" href={API_URL} crossOrigin="anonymous" /><script dangerouslySetInnerHTML={{ __html: PICTURE_SCRIPT }} /></head>
      <body
        className="h-full flex flex-col"
        style={{ 
          color: TEXT,
          WebkitFontSmoothing: 'auto'
        }}
      >
        {children}
      </body>
    </html>
  );
}
