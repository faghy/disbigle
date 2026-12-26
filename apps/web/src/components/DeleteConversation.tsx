import type { Account } from '@disbigle/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../api/errors.ts';
import { social } from '../api/social.ts';
import { ConfirmDialog } from './Dialog.tsx';
import { TrashIcon } from './icons.tsx';
import { displayName } from './StatusCard.tsx';

/** Deletes a private conversation for you, after asking: the others keep their copy. */
export function DeleteConversation({
  conversationId,
  people,
  onDeleted,
}: {
  conversationId: string;
  people: Account[];
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => social.deleteConversation(conversationId),
    onSuccess: () => {
      setConfirming(false);
      onDeleted?.();
      // The list and the unread count.
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
  const names = people.map(displayName).join(', ') || t('messages.onlyYou');

  return (
    <>
      <button
        type="button"
        onClick={() => {
          remove.reset();
          setConfirming(true);
        }}
        aria-label={t('messages.deleteWith', { names })}
        title={t('messages.delete')}
        className="shrink-0 rounded-full p-2 text-fg-muted hover:bg-surface-muted hover:text-danger focus-ring"
      >
        <TrashIcon size={18} />
      </button>
      {confirming && (
        <ConfirmDialog
          title={t('messages.deleteTitle')}
          description={
            remove.isError ? errorMessage(remove.error) : t('messages.deleteDescription')
          }
          confirmLabel={t('messages.delete')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}
