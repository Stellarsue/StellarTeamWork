"use client";

import { Suspense } from "react";
import { SquareTerminal } from "@multica/ui/icons";
import { TooltipHint } from "@multica/ui/components/common/tooltip-hint";
import { useT } from "@multica/views/i18n";
import { DashboardLayout, RAIL_ICON_BUTTON_CLASS } from "@multica/views/layout";
import { SearchCommand } from "@multica/views/search";
import { FloatingChat } from "@multica/views/chat/floating-chat";
import { WebNotificationBridge } from "@/components/web-notification-bridge";
import { WorkspaceDocumentTitle } from "@/platform/workspace-document-title";

const localCodexHref = process.env.NEXT_PUBLIC_LOCAL_CODEX === "true" ? "/auth/local-codex/" : undefined;

function LocalCodexLink({ href }: { href: string }) {
  const { t } = useT("layout");
  const label = t(($) => $.nav.local_codex);
  return (
    <TooltipHint label={label} side="right">
      {/* The local gateway serves a separate HTML document outside the Next.js router. */}
      <a href={href} aria-label={label} className={RAIL_ICON_BUTTON_CLASS}>
        <SquareTerminal />
      </a>
    </TooltipHint>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* useSearchParams requires a Suspense boundary in the app router. Sits
          outside DashboardLayout so the tab is named while the guard is still
          resolving the workspace. */}
      <Suspense fallback={null}>
        <WorkspaceDocumentTitle />
      </Suspense>
      <DashboardLayout
        localCodexHref={localCodexHref}
        connectionSettingsEnabled
        railFooterSlot={localCodexHref ? <LocalCodexLink href={localCodexHref} /> : null}
        extra={
          <>
            <SearchCommand />
            <WebNotificationBridge />
            <FloatingChat />
          </>
        }
      >
        {children}
      </DashboardLayout>
    </>
  );
}
