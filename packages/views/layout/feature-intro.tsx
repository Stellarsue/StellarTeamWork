"use client";

import { useId, type ReactNode } from "react";
import { BookOpen, type IconComponent } from "@multica/ui/icons";
import { buttonVariants } from "@multica/ui/components/ui/button";
import { docsLocalePrefix } from "../common/docs-locale";
import { useLocale, useT } from "../i18n";

export type FeatureDocsSlug =
  | "squads"
  | "projects"
  | "skills"
  | "autopilots"
  | "agents"
  | "daemon-runtimes"
  | "issue-wakeups"
  | "workspace-docs";

export function featureDocsHref(slug: FeatureDocsSlug, language?: string): string {
  return `https://multica.ai/docs${docsLocalePrefix(language)}/${slug}`;
}

interface FeatureIntroProps {
  icon: IconComponent;
  label: string;
  action: ReactNode;
  docs: FeatureDocsSlug;
  footer?: ReactNode;
  children?: ReactNode;
}

/** Empty collections show the real actions, setup checklist or starter templates. */
export function FeatureIntro({
  icon: Icon,
  label,
  action,
  docs,
  footer,
  children,
}: FeatureIntroProps) {
  const { t } = useT("layout");
  const locale = useLocale();
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="@container/intro flex min-h-0 flex-1 overflow-y-auto px-6 py-10"
    >
      <div className="m-auto w-full max-w-xl">
        <div className="flex flex-col items-center gap-4">
          <Icon aria-hidden="true" className="size-8 text-muted-foreground" />
          <h2 id={titleId} className="text-title font-semibold">
            {label}
          </h2>
          <div className="flex flex-wrap justify-center gap-2">
            {action}
            <a
              href={featureDocsHref(docs, locale)}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline" })}
            >
              <BookOpen aria-hidden="true" />
              {t(($) => $.feature_intro.read_docs)}
            </a>
          </div>
        </div>
        {footer && <div className="mx-auto mt-6 max-w-md">{footer}</div>}
        {children && <div className="mt-8">{children}</div>}
      </div>
    </section>
  );
}
