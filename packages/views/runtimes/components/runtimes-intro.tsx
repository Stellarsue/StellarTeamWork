"use client";

import type { ReactNode } from "react";
import { Server } from "@multica/ui/icons";
import { FeatureIntro } from "../../layout/feature-intro";
import { useT } from "../../i18n";

export function RuntimesIntro({
  action,
}: {
  /** The page's add-runtime menu, so every way to add one stays reachable. */
  action: ReactNode;
}) {
  const { t } = useT("runtimes");

  return (
    <FeatureIntro
      icon={Server}
      label={t(($) => $.page.title)}
      docs="daemon-runtimes"
      action={action}
    />
  );
}
