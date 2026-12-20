import { DocumentPage, DocumentSections } from "./document-page";
import { createLandingDict } from "../i18n/dictionary";
import { getRequestLocale } from "@/lib/request-locale";

export async function PrivacyDocument() {
  const t = createLandingDict(await getRequestLocale());
  const p = t.privacy;

  return (
    <DocumentPage title={p.title} meta={p.lastUpdated} intro={p.intro}>
      <DocumentSections sections={p.sections} />
    </DocumentPage>
  );
}
