"use client";

import { FileText, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function DocsIntro({
  onCreate,
  creating = false,
}: {
  onCreate: () => void;
  creating?: boolean;
}) {
  const { t } = useT("docs");

  return (
    <FeatureIntro
      icon={FileText}
      label={t(($) => $.kb)}
      docs="workspace-docs"
      action={
        <Button onClick={onCreate} disabled={creating}>
          <Plus aria-hidden="true" />
          {t(($) => $.actions.new_doc)}
        </Button>
      }
    />
  );
}
