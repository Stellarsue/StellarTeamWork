"use client";

import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plug, Loader2 } from "@multica/ui/icons";
import { useWorkspaceId } from "@multica/core/hooks";
import {
  runtimeProfileListOptions,
  useCreateRuntimeProfile,
} from "@multica/core/runtimes";
import { Button } from "@multica/ui/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { useT } from "../../i18n";

export function OpenAICompatibleDialog({
  daemonId,
  onClose,
}: {
  daemonId?: string | null;
  onClose: () => void;
}) {
  const { t } = useT("runtimes");
  const wsId = useWorkspaceId();
  const { data: profiles = [] } = useQuery(runtimeProfileListOptions(wsId));
  const createProfile = useCreateRuntimeProfile(wsId);
  const [name, setName] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");

  const openAIProfiles = profiles.filter(
    (profile) => profile.profile_kind === "openai_compatible",
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedURL = baseURL.trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s/]+(?:\/[^\s]*)?$/i.test(normalizedURL)) {
      toast.error(t(($) => $.openai_compatible.error));
      return;
    }
    try {
      const request = {
        display_name: name.trim(),
        profile_kind: "openai_compatible",
        protocol_family: "codex",
        runtime_type: "codex",
        command_name: "codex",
        openai_base_url: normalizedURL,
        openai_model: model.trim(),
        openai_api_key: apiKey,
      } as const;
      if (daemonId) {
        await createProfile.mutateAsync({ ...request, daemon_id: daemonId });
      } else {
        // The backend selects the caller's sole local machine when the web
        // client cannot provide the daemon id. Desktop still sends it when it
        // is available, which avoids ambiguity on multi-machine workspaces.
        await createProfile.mutateAsync(request);
      }
      toast.success(t(($) => $.openai_compatible.success));
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(($) => $.openai_compatible.error),
      );
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88%] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plug aria-hidden="true" className="size-4 text-muted-foreground" />
            {t(($) => $.openai_compatible.title)}
          </DialogTitle>
          <DialogDescription>
            {t(($) => $.openai_compatible.dialog_description)}
          </DialogDescription>
        </DialogHeader>

        {openAIProfiles.length > 0 && (
          <div className="rounded-md border bg-muted/20 p-3">
            <p className="mb-2 text-caption font-medium text-muted-foreground">
              {t(($) => $.openai_compatible.description)}
            </p>
            <div className="space-y-1.5">
              {openAIProfiles.map((profile) => (
                <div
                  key={profile.id}
                  className="flex items-center justify-between gap-3 text-sm"
                >
                  <span className="truncate font-medium">{profile.display_name}</span>
                  <span className="truncate text-caption text-muted-foreground">
                    {profile.openai_model || profile.command_name}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-name">
              {t(($) => $.openai_compatible.name_label)}
            </Label>
            <Input
              id="openai-compatible-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t(($) => $.openai_compatible.name_placeholder)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-base-url">
              {t(($) => $.openai_compatible.base_url_label)}
            </Label>
            <Input
              id="openai-compatible-base-url"
              type="url"
              value={baseURL}
              onChange={(event) => setBaseURL(event.target.value)}
              placeholder={t(($) => $.openai_compatible.base_url_placeholder)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-model">
              {t(($) => $.openai_compatible.model_label)}
            </Label>
            <Input
              id="openai-compatible-model"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder={t(($) => $.openai_compatible.model_placeholder)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="openai-compatible-api-key">
              {t(($) => $.openai_compatible.api_key_label)}
            </Label>
            <Input
              id="openai-compatible-api-key"
              type="password"
              autoComplete="new-password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={t(($) => $.openai_compatible.api_key_placeholder)}
              required
            />
            <p className="text-caption text-muted-foreground">
              {t(($) => $.openai_compatible.api_key_hint)}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t(($) => $.openai_compatible.cancel)}
            </Button>
            <Button
              type="submit"
              disabled={createProfile.isPending}
            >
              {createProfile.isPending && (
                <Loader2 aria-hidden="true" className="animate-spin" />
              )}
              {t(($) => $.openai_compatible.submit)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
