"use client";

import { useEffect, useState } from "react";
import { onlineManager } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Project } from "@multica/core/types";
import { useUpdateProject } from "@multica/core/projects/mutations";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Label } from "@multica/ui/components/ui/label";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { EmojiPicker } from "@multica/ui/components/common/emoji-picker";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useT } from "../../i18n";

function normalizedText(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed || null;
}

export function ProjectEditDialog({
  project,
  open,
  onOpenChange,
}: {
  project: Project;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useT("projects");
  const { t: tModals } = useT("modals");
  const updateProject = useUpdateProject();
  const [title, setTitle] = useState(project.title);
  const [description, setDescription] = useState(project.description ?? "");
  const [icon, setIcon] = useState(project.icon ?? "");
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const pending = updateProject.isPending;

  useEffect(() => {
    if (!open) return;
    setTitle(project.title);
    setDescription(project.description ?? "");
    setIcon(project.icon ?? "");
    setIconPickerOpen(false);
  }, [open, project.id, project.title, project.description, project.icon]);

  const handleSubmit = async () => {
    if (pending) return;

    const nextTitle = title.trim();
    if (!nextTitle) {
      toast.error(tModals(($) => $.rename_project.title_required));
      return;
    }

    const nextDescription = normalizedText(description);
    const nextIcon = normalizedText(icon);
    const unchanged =
      nextTitle === project.title.trim() &&
      nextDescription === normalizedText(project.description) &&
      nextIcon === normalizedText(project.icon);
    if (unchanged) {
      onOpenChange(false);
      return;
    }

    if (!onlineManager.isOnline()) {
      toast.error(t(($) => $.detail.toast_project_update_failed));
      return;
    }

    try {
      await updateProject.mutateAsync({
        id: project.id,
        title: nextTitle,
        description: nextDescription,
        icon: nextIcon,
      });
      toast.success(t(($) => $.detail.toast_project_updated));
      onOpenChange(false);
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.detail.toast_project_update_failed),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onOpenChange(false);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t(($) => $.detail.edit_action)}</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="project-edit-title">{t(($) => $.table.name)}</Label>
            <Input
              id="project-edit-title"
              value={title}
              disabled={pending}
              placeholder={t(($) => $.detail.title_placeholder)}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="project-edit-description">{t(($) => $.detail.section_description)}</Label>
            <Textarea
              id="project-edit-description"
              value={description}
              disabled={pending}
              rows={5}
              placeholder={t(($) => $.detail.description_placeholder)}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t(($) => $.detail.icon_tooltip)}</Label>
            <Popover open={iconPickerOpen} onOpenChange={setIconPickerOpen}>
              <PopoverTrigger
                render={
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    className="justify-start gap-2"
                  />
                }
              >
                <span className="text-lg leading-none">{icon || "📁"}</span>
                <span className="text-muted-foreground">{t(($) => $.detail.icon_tooltip)}</span>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-auto p-0">
                <EmojiPicker
                  onSelect={(emoji) => {
                    setIcon(emoji);
                    setIconPickerOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {tModals(($) => $.common.cancel)}
            </Button>
            <Button type="submit" size="sm" disabled={pending} aria-busy={pending}>
              {pending && <Spinner className="size-3.5" aria-hidden="true" />}
              {tModals(($) => $.rename_project.submit)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
