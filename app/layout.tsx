import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sales reversals | ConnectReseller", description: "Sales reversal credits across CR_IND and CR_GLB" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <footer className="foot">SantOS</footer>
      </body>
    </html>
  );
}
