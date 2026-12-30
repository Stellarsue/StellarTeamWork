"use client";

import type { ReactNode } from "react";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@multica/ui/components/ui/card";
import { Button } from "@multica/ui/components/ui/button";
import { Loader2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { formatCliCallbackHost } from "./cli-callback";

export interface CliAuthorizeCardProps {
  logo?: ReactNode;
  email: string;
  callbackUrl: string;
  loading?: boolean;
  error?: string;
  onAuthorize: () => void;
  secondaryLabel: string;
  onSecondaryAction: () => void;
  /** Render only the inner card sections when hosted inside an outer animated Card. */
  embedded?: boolean;
}

export function CliAuthorizeCard({
  logo,
  email,
  callbackUrl,
  loading = false,
  error,
  onAuthorize,
  secondaryLabel,
  onSecondaryAction,
  embedded = false,
}: CliAuthorizeCardProps) {
  const { t } = useT("auth");
  const callbackHost = formatCliCallbackHost(callbackUrl);

  const sections = (
    <div className="flex flex-col gap-4">
      <CardHeader
        className={cn("text-center", embedded && "items-center gap-1.5 p-0")}
      >
        {logo && <div className="mx-auto mb-4">{logo}</div>}
        <CardTitle className="text-display-sm font-semibold">
          {t(($) => $.cli.title)}
        </CardTitle>
        <CardDescription className="text-pretty">
          {t(($) => $.cli.description, { email })}
        </CardDescription>
      </CardHeader>
      <CardContent className={cn("flex flex-col gap-3", embedded && "p-0")}>
        <div className="rounded-lg border bg-muted/50 px-3.5 py-2.5 text-center">
          <p className="text-caption text-muted-foreground">
            {t(($) => $.cli.callback_host_label)}
          </p>
          <p
            data-testid="cli-callback-host"
            className="mt-1 font-mono text-body font-medium text-foreground break-all"
          >
            {callbackHost}
          </p>
        </div>
        {error && (
          <p className="text-center text-body text-destructive">{error}</p>
        )}
        <Button
          onClick={onAuthorize}
          disabled={loading}
          variant="brand"
          className="h-11 w-full rounded-xl text-body font-medium"
          size="lg"
        >
          {loading ? (
            <>
              <Loader2 className="animate-spin motion-reduce:animate-none" />
              {t(($) => $.cli.authorizing)}
            </>
          ) : (
            t(($) => $.cli.authorize)
          )}
        </Button>
        <Button
          variant="ghost"
          className="h-9 w-full rounded-xl text-body text-muted-foreground hover:text-foreground"
          disabled={loading}
          onClick={onSecondaryAction}
        >
          {secondaryLabel}
        </Button>
      </CardContent>
    </div>
  );

  if (embedded) return sections;

  return (
    <div className="flex min-h-svh items-center justify-center">
      <Card className="w-full max-w-sm">{sections}</Card>
    </div>
  );
}
