import { DocumentPage, DocumentSections } from "@/features/landing/components/document-page";
import { TERMS } from "@/features/landing/terms-content";

export default function TermsPage() {
  return (
    <DocumentPage title={TERMS.title} meta={TERMS.meta} intro={TERMS.intro}>
      <DocumentSections sections={TERMS.sections} />
    </DocumentPage>
  );
}
