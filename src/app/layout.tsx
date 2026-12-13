import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "Iris · Optometry EHR", template: "%s · Iris" },
  description:
    "A focused clinical workspace for independent optometry. Synthetic development preview.",
};
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
