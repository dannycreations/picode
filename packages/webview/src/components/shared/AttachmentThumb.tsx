import { cn } from 'cn';
import { FileTextIcon } from 'lucide-react';

import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { FC } from 'react';
import type { Attachment } from '@pi-code/shared/core/types';

export const AttachmentThumb: FC<Attachment> = (attachment) => {
  const isImage = attachment.kind === 'image';
  const dataUrl = isImage ? attachment.dataUrl : undefined;

  return (
    <Tooltip content="Click to view">
      <div
        className="attachment-thumb"
        onClick={() => {
          useChatStore.getState().send({ type: 'open_attachment', attachment });
        }}
      >
        {isImage ? (
          <img src={dataUrl} alt="attachment" className="w-full h-full object-cover" />
        ) : (
          <FileTextIcon className="w-4 h-4 text-vscode-foreground" />
        )}
      </div>
    </Tooltip>
  );
};

interface AttachmentRowProps {
  readonly attachments: readonly Attachment[] | undefined;
  readonly onRemove?: (index: number) => void;
  readonly className?: string;
}

export const AttachmentRow: FC<AttachmentRowProps> = ({ attachments, onRemove, className }) => {
  if (!attachments || attachments.length === 0) return null;

  return (
    <div className={cn('flex flex-wrap gap-2 items-start', className ?? 'mt-2')}>
      {attachments.map((attachment, idx) =>
        onRemove ? (
          <div key={idx} className="relative rounded overflow-hidden">
            <AttachmentThumb {...attachment} />
            <Tooltip content="Remove attachment">
              <button
                onClick={() => onRemove(idx)}
                className="absolute top-0.5 right-0.5 w-3.5 h-3.5 bg-black/70 hover:bg-black text-white text-xs rounded-full flex items-center justify-center border-none cursor-pointer"
              >
                ×
              </button>
            </Tooltip>
          </div>
        ) : (
          <AttachmentThumb key={idx} {...attachment} />
        ),
      )}
    </div>
  );
};
