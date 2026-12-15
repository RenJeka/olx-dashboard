import { Button, Text } from '@chakra-ui/react';
import {
  DialogBackdrop,
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
} from './ui/dialog';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Що станеться з пов'язаними даними. */
  description: string;
  isPending: boolean;
  onConfirm: () => void;
}

/** Alert-діалог підтвердження видалення: «Скасувати» / «Видалити»; діалог закриває викликач після успіху. */
export function ConfirmDeleteDialog({ open, onOpenChange, title, description, isPending, onConfirm }: Props) {
  return (
    <DialogRoot
      role="alertdialog"
      placement="center"
      size="sm"
      open={open}
      onOpenChange={(d) => onOpenChange(d.open)}
    >
      <DialogBackdrop />
      <DialogContent>
        <DialogCloseTrigger />
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Text>{description}</Text>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Скасувати
          </Button>
          <Button colorPalette="danger" loading={isPending} onClick={onConfirm}>
            Видалити
          </Button>
        </DialogFooter>
      </DialogContent>
    </DialogRoot>
  );
}
