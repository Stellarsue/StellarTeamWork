import Link from "next/link";
import { StellarsueWordmark } from "@multica/ui/components/common/multica-wordmark";
import { getRequestLocale } from "@/lib/request-locale";
import { createLandingDict } from "@/features/landing/i18n/dictionary";

export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  const copy = createLandingDict(await getRequestLocale());
  return (
    <div className="landing-light h-full overflow-y-auto bg-white text-black">
      <header className="mx-auto max-w-[720px] px-6 pt-8">
        <Link href="/" aria-label="Stellarsue">
          <StellarsueWordmark className="h-6" />
        </Link>
      </header>
      {children}
      <footer className="mx-auto max-w-[720px] px-6 pb-8 text-caption">
        {copy.copyright.replace("{year}", String(new Date().getFullYear()))}
      </footer>
    </div>
  );
}
