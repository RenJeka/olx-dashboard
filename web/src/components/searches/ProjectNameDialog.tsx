import { useEffect, useState, type ReactNode } from 'react';
import { Box, Button, Field, Input, Stack } from '@chakra-ui/react';
import {
  DialogBackdrop,
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
} from '../ui/dialog';
import { DIALOG_SIZE } from '../../theme';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Назва в полі при кожному відкритті. */
  initialName: string;
  placeholder?: string;
  submitLabel: ReactNode;
  isPending: boolean;
  /** Обрізана непорожня назва; запит, тости й закриття — у викликача. */
  onSubmit: (name: string) => void;
}

/** Модалка з одним полем «Назва» проєкту — створення чи перейменування. */
export function ProjectNameDialog({
  open,
  onOpenChange,
  title,
  initialName,
  placeholder,
  submitLabel,
  isPending,
  onSubmit,
}: Props) {
  const [name, setName] = useState(initialName);

  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) onSubmit(trimmed);
  }

  return (
    <DialogRoot
      open={open}
      onOpenChange={(d) => onOpenChange(d.open)}
      size={DIALOG_SIZE.form}
      placement="center"
    >
      <DialogBackdrop />
      <DialogContent>
        <DialogCloseTrigger />
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <Box as="form" onSubmit={submit}>
          <DialogBody>
            <Stack gap={3}>
              <Field.Root required>
                <Field.Label>
                  Назва <Field.RequiredIndicator />
                </Field.Label>
                <Input size="sm" placeholder={placeholder} value={name} onChange={(e) => setName(e.target.value)} />
              </Field.Root>
            </Stack>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Скасувати
            </Button>
            <Button type="submit" colorPalette="accent" loading={isPending} disabled={!name.trim()}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </Box>
      </DialogContent>
    </DialogRoot>
  );
}
