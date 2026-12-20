"use client";

import type { ReactNode } from "react";
import { Bot, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function AgentsIntro({
  onCreate,
  checklist,
}: {
  onCreate: () => void;
  checklist?: ReactNode;
}) {
  const { t } = useT("agents");

  return (
    <FeatureIntro
      footer={checklist}
      icon={Bot}
      label={t(($) => $.page.title)}
      docs="agents"
      action={
        <Button onClick={onCreate}>
          <Plus aria-hidden="true" />
          {t(($) => $.page.new_agent)}
        </Button>
      }
    />
  );
}
