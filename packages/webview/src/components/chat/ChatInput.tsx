import { cn } from 'cn';
import { Paperclip, Send } from 'lucide-react';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';

import { logger } from '@pi-code/shared/core/logger';
import { defaultSettingValue } from '@pi-code/shared/core/settings';
import { standardizePath } from '@pi-code/shared/utilities/common';
import { classifyFileByContent } from '@pi-code/webview/components/chat/helpers/attachment';
import { applyCommand, matchCommands, readCommandQuery } from '@pi-code/webview/components/chat/helpers/command';
import { splitTokenSegments } from '@pi-code/webview/components/chat/helpers/highlight';
import { useChatMention, useChatTag, useSuggestion } from '@pi-code/webview/components/chat/hooks/useSuggestion';
import { CommandMenu, SuggestionMenu } from '@pi-code/webview/components/chat/SuggestionMenu';
import { AttachmentRow } from '@pi-code/webview/components/shared/AttachmentThumb';
import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { ChangeEvent, ClipboardEvent, KeyboardEvent, RefObject } from 'react';
import type { CommandItem } from '@pi-code/shared/core/protocol';
import type { Attachment } from '@pi-code/shared/core/types';
import type { CommitTagItem } from '@pi-code/webview/components/chat/helpers/mention';
import type { UseSuggestionReturn } from '@pi-code/webview/components/chat/hooks/useSuggestion';

interface ChatInputProps {
  readonly onSend: (text: string, attachments: Attachment[]) => void;
  readonly sendingDisabled: boolean;
  readonly placeholderText: string;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly supportsImages: boolean;
}

type SuggestionController = Pick<UseSuggestionReturn<unknown>, 'handleKeyDown' | 'handleChange' | 'close' | 'syncCaret'>;

function fileExtension(filename: string): string {
  const lastDot = filename.lastIndexOf('.');
  if (lastDot === -1 || lastDot === filename.length - 1) return '';
  return filename.slice(lastDot + 1).toLowerCase();
}

export const ChatInput = memo(({ onSend, sendingDisabled, placeholderText, textareaRef, supportsImages }: ChatInputProps) => {
  const [isFocused, setIsFocused] = useState(false);
  const inputValue = useChatStore((state) => state.inputValue);
  // Stable identity: the suggestion hooks memoize their selection callbacks on it.
  const setInputValue = useCallback((value: string) => {
    useChatStore.setState({ inputValue: value });
  }, []);
  const appendToInput = useChatStore((state) => state.appendToInput);
  const commands = useChatStore((state) => state.commands);
  const selectedAttachments = useChatStore((state) => state.inputAttachments);
  const settings = useChatStore((state) => state.settings);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const matchRef = useRef<HTMLDivElement>(null);

  const resolveCommands = useCallback((query: string) => matchCommands(commands, query), [commands]);
  const command = useSuggestion<CommandItem>({
    value: inputValue,
    setValue: setInputValue,
    textareaRef,
    readQuery: readCommandQuery,
    applyInsertion: (text, _caret, item) => applyCommand(text, item.name),
    resolveItems: resolveCommands,
  });
  const mention = useChatMention({ value: inputValue, setValue: setInputValue, textareaRef });
  const commit = useChatTag({ value: inputValue, setValue: setInputValue, textareaRef });
  const suggestionControllers: readonly SuggestionController[] = [command, mention, commit];

  const segments = useMemo(() => splitTokenSegments(inputValue, commands), [inputValue, commands]);
  const minTextAttachment = settings?.minTextAttachment ?? defaultSettingValue('minTextAttachment');

  // Drop any staged images when the active model cannot accept them, so the
  // user cannot send attachments the model would reject. Text attachments stay,
  // because they are delivered as plain text the model can always read.
  useEffect(() => {
    if (supportsImages) return;
    // Writing to the store wakes every subscriber, so skip the write when
    // there is no image to drop.
    if (!selectedAttachments.some((attachment) => attachment.kind === 'image')) return;
    useChatStore.setState((state) => ({ inputAttachments: state.inputAttachments.filter((attachment) => attachment.kind !== 'image') }));
  }, [supportsImages, selectedAttachments]);

  const pushAttachment = (attachment: Attachment): void => {
    useChatStore.setState((state) => ({ inputAttachments: [...state.inputAttachments, attachment] }));
  };

  const attachImage = async (file: File): Promise<void> => {
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
          if (e.target?.result) {
            resolve(e.target.result as string);
          } else {
            reject(new Error('File reading resulted in empty payload.'));
          }
        };
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      pushAttachment({ kind: 'image', dataUrl });
    } catch (err) {
      logger.error('Failed to attach image:', err);
    }
  };

  const attachTextFile = async (file: File): Promise<void> => {
    try {
      const content = await file.text();
      pushAttachment({ kind: 'text', content, language: fileExtension(file.name) || undefined });
    } catch (err) {
      logger.error('Failed to attach text file:', err);
    }
  };

  const addTextAttachment = (content: string): void => pushAttachment({ kind: 'text', content });

  const canSend = inputValue.trim().length > 0 || selectedAttachments.length > 0;

  const handleSend = () => {
    if (canSend && !sendingDisabled) {
      onSend(inputValue, selectedAttachments);
      setInputValue('');
      useChatStore.setState({ inputAttachments: [] });
    }
  };

  const handleKeyDown = async (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // An open suggestion popover owns navigation and acceptance keys.
    if (suggestionControllers.some((controller) => controller.handleKeyDown(e))) return;

    // Ctrl+Shift+V (or Cmd+Shift+V on Mac) inverts the default paste
    // behaviour: long text is inserted inline, short text becomes an
    // explicit attachment.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
      e.preventDefault();
      try {
        const text = await navigator.clipboard.readText();
        if (!text) return;
        if (text.length >= minTextAttachment) appendToInput(text);
        else addTextAttachment(text);
      } catch {
        // Clipboard access denied or failed - ignore
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setInputValue(e.target.value);
    suggestionControllers.forEach((controller) => controller.handleChange(e));
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const kind = await classifyFileByContent(file);
    if (kind === 'text') {
      await attachTextFile(file);
    } else if (kind === 'image' && supportsImages) {
      await attachImage(file);
    }

    // Reset input so the same file can be re-selected if needed.
    e.target.value = '';
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    if (supportsImages) {
      const imageFiles = Array.from(items)
        .filter((item) => item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => file !== null);

      if (imageFiles.length > 0) {
        e.preventDefault();
        await Promise.all(imageFiles.map(attachImage));
        return;
      }
    }

    // A large plain-text paste becomes a text attachment instead of filling
    // the composer, so the transcript keeps a short prompt and the pasted
    // content reaches the model as a markdown block.
    const pasted = e.clipboardData.getData('text');
    if (pasted.length >= minTextAttachment) {
      e.preventDefault();
      addTextAttachment(pasted);
    }
  };

  const isSendButtonActive = canSend && !sendingDisabled;

  return (
    <div className="relative flex flex-col px-3.5 pt-2 pb-1 outline-none w-full box-border bg-vscode-sideBar-background shrink-0">
      <AttachmentRow
        attachments={selectedAttachments}
        className="mb-2"
        onRemove={(idx) => useChatStore.setState((state) => ({ inputAttachments: state.inputAttachments.filter((_, i) => i !== idx) }))}
      />

      <div
        className={cn(
          'relative flex flex-col rounded border transition-all duration-150',
          isFocused ? 'border-vscode-focusBorder ring-1 ring-vscode-focusBorder' : 'border-vscode-input-border bg-vscode-input-background',
        )}
      >
        {command.isOpen && (
          <CommandMenu commands={command.items} selectedIndex={command.selectedIndex} onSelect={command.select} onHover={command.setSelectedIndex} />
        )}
        {mention.isOpen && (
          <SuggestionMenu<string>
            items={mention.items}
            selectedIndex={mention.selectedIndex}
            onSelect={mention.select}
            onHover={mention.setSelectedIndex}
            renderItem={(path) => <span className="truncate font-mono text-xs">{standardizePath(path)}</span>}
          />
        )}
        {commit.isOpen && (
          <SuggestionMenu<CommitTagItem>
            items={commit.items}
            selectedIndex={commit.selectedIndex}
            onSelect={commit.select}
            onHover={commit.setSelectedIndex}
            renderItem={(item, isSelected) => (
              <>
                <div className="truncate font-semibold text-xs">{item.label}</div>
                <div className={cn('truncate text-xs', isSelected ? 'opacity-80' : 'text-vscode-descriptionForeground')}>{item.description}</div>
              </>
            )}
          />
        )}
        <div className="relative flex">
          <div
            ref={matchRef}
            aria-hidden="true"
            className={cn(
              'chat-input-text',
              'absolute inset-0 overflow-hidden whitespace-pre-wrap break-words text-transparent pointer-events-none select-none',
            )}
          >
            {segments.map((segment, index) =>
              segment.highlighted ? (
                <mark key={index} className="command-match">
                  {segment.text}
                </mark>
              ) : (
                <Fragment key={index}>{segment.text}</Fragment>
              ),
            )}
            {/* A block box collapses its trailing newline; pad it so the mirror keeps the textarea's height. */}
            {inputValue.endsWith('\n') ? '\n' : ''}
          </div>

          <TextareaAutosize
            ref={textareaRef}
            value={inputValue}
            onChange={handleChange}
            onFocus={() => setIsFocused(true)}
            onBlur={() => {
              setIsFocused(false);
              suggestionControllers.forEach((controller) => controller.close());
            }}
            onKeyDown={handleKeyDown}
            onSelect={() => suggestionControllers.forEach((controller) => controller.syncCaret())}
            onPaste={handlePaste}
            onScroll={(e) => {
              if (matchRef.current) matchRef.current.scrollTop = e.currentTarget.scrollTop;
            }}
            placeholder={placeholderText}
            disabled={sendingDisabled}
            minRows={3}
            maxRows={6}
            className={cn(
              'chat-input-text',
              'relative w-full bg-transparent text-vscode-input-foreground border-none outline-none resize-none z-10 scrollbar-none',
            )}
          />
        </div>

        <div className="flex justify-between items-center px-2.5 pb-2 pt-1 z-20 pointer-events-auto">
          <div className="flex items-center gap-1.5 ml-auto">
            <input type="file" ref={fileInputRef} onChange={handleAttachFile} className="hidden" />
            <Tooltip content="Add attachment">
              <button onClick={() => fileInputRef.current?.click()} className="icon-button">
                <Paperclip size={14} />
              </button>
            </Tooltip>

            <Tooltip content="Send message (Enter)">
              <button
                onClick={handleSend}
                disabled={!isSendButtonActive}
                className={cn('action-button p-1.5', isSendButtonActive ? '' : 'action-button-secondary opacity-40 cursor-not-allowed')}
              >
                <Send size={14} fill="currentColor" />
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
});
