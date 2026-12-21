"use client";

import { useState } from "react";
import { Database, Globe, Server } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { useT } from "../i18n";
import {
  readConnectionSettings,
  saveConnectionSettings,
  type ConnectionMode,
} from "@multica/core/platform";

export function ConnectionSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("layout");
  const current = readConnectionSettings();
  const [mode, setMode] = useState<ConnectionMode>(current.mode);
  const [localApiUrl, setLocalApiUrl] = useState(current.localApiUrl);
  const [remoteApiUrl, setRemoteApiUrl] = useState(current.remoteApiUrl);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      const settings = readConnectionSettings();
      setMode(settings.mode);
      setLocalApiUrl(settings.localApiUrl);
      setRemoteApiUrl(settings.remoteApiUrl);
    }
    onOpenChange(next);
  };

  const save = () => {
    saveConnectionSettings({ mode, localApiUrl, remoteApiUrl });
    onOpenChange(false);
    window.location.reload();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(($) => $.account.connection_settings.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.account.connection_settings.description)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <button
            type="button"
            aria-pressed={mode === "local"}
            onClick={() => setMode("local")}
            className={`flex items-start gap-3 rounded-lg border p-3 text-left ${mode === "local" ? "border-brand bg-brand/8" : "border-border hover:bg-muted"}`}
          >
            <Database className="mt-0.5 size-5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t(($) => $.account.connection_settings.local_title)}</span>
              <span className="mt-1 block text-caption text-muted-foreground">{t(($) => $.account.connection_settings.local_description)}</span>
            </span>
          </button>
          {mode === "local" && (
            <label className="grid gap-1.5 pl-8 text-caption text-muted-foreground">
              {t(($) => $.account.connection_settings.local_url)}
              <Input value={localApiUrl} onChange={(event) => setLocalApiUrl(event.target.value)} placeholder="http://localhost:8080" />
            </label>
          )}
          <button
            type="button"
            aria-pressed={mode === "remote"}
            onClick={() => setMode("remote")}
            className={`flex items-start gap-3 rounded-lg border p-3 text-left ${mode === "remote" ? "border-brand bg-brand/8" : "border-border hover:bg-muted"}`}
          >
            <Globe className="mt-0.5 size-5 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t(($) => $.account.connection_settings.remote_title)}</span>
              <span className="mt-1 block text-caption text-muted-foreground">{t(($) => $.account.connection_settings.remote_description)}</span>
            </span>
          </button>
          {mode === "remote" && (
            <label className="grid gap-1.5 pl-8 text-caption text-muted-foreground">
              {t(($) => $.account.connection_settings.remote_url)}
              <Input value={remoteApiUrl} onChange={(event) => setRemoteApiUrl(event.target.value)} placeholder="https://api.example.com" />
            </label>
          )}
          <div className="flex items-start gap-2 rounded-md bg-muted/60 p-2.5 text-caption text-muted-foreground">
            <Server className="mt-0.5 size-4 shrink-0" />
            <span>{t(($) => $.account.connection_settings.reload_hint)}</span>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t(($) => $.account.connection_settings.cancel)}</Button>
          <Button onClick={save} disabled={mode === "remote" && !remoteApiUrl.trim()}>{t(($) => $.account.connection_settings.save)}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
