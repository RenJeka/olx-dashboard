import { IconButton } from '@chakra-ui/react';
import { LuChevronDown, LuChevronUp } from 'react-icons/lu';
import { Tooltip } from '../ui/tooltip';

type Direction = 'up' | 'down';

interface Props {
  isFirst: boolean;
  isLast: boolean;
  /** Поки йде попереднє пересування — обидві кнопки вимкнено. */
  isPending: boolean;
  onMove: (direction: Direction) => void;
  /** Що пересуваємо — для підпису кнопки читачем екрана («Пересунути проєкт вгору»); без нього — «Пересунути вгору». */
  subject?: string;
}

const BUTTONS: { direction: Direction; label: string; Icon: typeof LuChevronUp }[] = [
  { direction: 'up', label: 'вгору', Icon: LuChevronUp },
  { direction: 'down', label: 'вниз', Icon: LuChevronDown },
];

/** Пара стрілок ручного порядку ↑/↓ (проєкти, пошуки); крайні вимкнено. Клік не доходить до рядка під кнопками. */
export function MoveButtons({ isFirst, isLast, isPending, onMove, subject }: Props) {
  return (
    <>
      {BUTTONS.map(({ direction, label, Icon }) => (
        <Tooltip key={direction} content={`Пересунути ${label}`}>
          <IconButton
            aria-label={subject ? `Пересунути ${subject} ${label}` : `Пересунути ${label}`}
            size="2xs"
            variant="ghost"
            disabled={(direction === 'up' ? isFirst : isLast) || isPending}
            onClick={(e) => {
              e.stopPropagation();
              onMove(direction);
            }}
          >
            <Icon />
          </IconButton>
        </Tooltip>
      ))}
    </>
  );
}
