import { TooltipProvider } from "@/components/ui/tooltip";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./theme.css";
import "./style.css";

export const metadata = {
  title: "Postdock • Social planner",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `try {
              const key = "postdock-theme";
              const legacy = "postline-theme";
              const mode = localStorage.getItem(key) ?? localStorage.getItem(legacy);
              if (mode === "dark" || mode === "light") {
                document.documentElement.dataset.theme = mode;
                localStorage.setItem(key, mode);
              }
              localStorage.removeItem(legacy);
            } catch {}`,
          }}
        />
      </head>
      <body>
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
