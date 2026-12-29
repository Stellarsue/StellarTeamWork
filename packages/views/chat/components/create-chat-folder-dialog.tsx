"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { useCreateChatFolder } from "@multica/core/chat/mutations";
import { useT } from "../../i18n";

export function CreateChatFolderDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useT("chat");
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const createFolder = useCreateChatFolder();
  const pending = createFolder.isPending;

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error(t(($) => $.folders.name_required));
      return;
    }
    try {
      await createFolder.mutateAsync(trimmed);
      toast.success(t(($) => $.folders.created));
      setName("");
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(($) => $.folders.create_failed),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !pending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md" initialFocus={() => inputRef.current}>
        <DialogHeader>
          <DialogTitle>{t(($) => $.folders.new_folder)}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <Input
            ref={inputRef}
            value={name}
            disabled={pending}
            placeholder={t(($) => $.folders.name_placeholder)}
            aria-label={t(($) => $.folders.name_placeholder)}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
          />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={onClose}>
            {t(($) => $.folders.cancel)}
          </Button>
          <Button type="button" size="sm" disabled={pending} aria-busy={pending} onClick={() => void handleSubmit()}>
            {pending && <Spinner className="size-3.5" aria-hidden="true" />}
            {pending ? t(($) => $.folders.creating) : t(($) => $.folders.create)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
