"use client";

import { ArrowUpRight, BookOpen, CircleHelp } from "@multica/ui/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { useConfigStore } from "@multica/core/config";
import { useT } from "../i18n";
import { docsLocalePrefix } from "../common/docs-locale";
import { RAIL_ICON_BUTTON_CLASS } from "./rail-styles";
import { DOCS_URL } from "./help-links";

export function HelpLauncher() {
  const { t, i18n } = useT("layout");
  const serverVersion = useConfigStore((state) => state.serverVersion);
  return (
    <DropdownMenu>
      <TooltipHint label={t(($) => $.help.trigger)} side="right">
        <DropdownMenuTrigger
          aria-label={t(($) => $.help.trigger)}
          className={RAIL_ICON_BUTTON_CLASS}
        >
          <CircleHelp />
        </DropdownMenuTrigger>
      </TooltipHint>
      <DropdownMenuContent
        align="end"
        side="right"
        sideOffset={8}
        className="min-w-40 max-w-56"
      >
        <DropdownMenuItem
          render={
            <a
              href={`${DOCS_URL}${docsLocalePrefix(i18n.language)}`}
              target="_blank"
              rel="noopener noreferrer"
            />
          }
        >
          <BookOpen className="h-3.5 w-3.5" />
          {t(($) => $.help.docs)}
          <ArrowUpRight className="size-3 translate-y-px text-faint-foreground" />
        </DropdownMenuItem>
        {serverVersion && (
          <>
            <DropdownMenuSeparator />
            {/* DropdownMenuLabel renders Base UI's Menu.GroupLabel, which reads
                a Menu.Group context and throws if it has no Group ancestor. It
                must always be wrapped in a DropdownMenuGroup — without it the
                Help menu crashes the whole app on open (no error boundary sits
                above the rail). */}
            <DropdownMenuGroup>
              <DropdownMenuLabel className="font-normal break-words">
                {t(($) => $.help.server_version, { version: serverVersion })}
              </DropdownMenuLabel>
            </DropdownMenuGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
