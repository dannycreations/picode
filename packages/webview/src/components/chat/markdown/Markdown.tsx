import { memo, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { visit } from 'unist-util-visit';

import { splitOnOccurrences } from '@pi-code/shared/utilities/common';
import { CodeBlock } from '@pi-code/webview/components/chat/CodeBlock';
import { MermaidBlock } from '@pi-code/webview/components/chat/markdown/MermaidBlock';
import { CopyButton } from '@pi-code/webview/components/shared/CopyButton';
import { SEARCH_HIT_ACTIVE_CLASS, SEARCH_HIT_CLASS } from '@pi-code/webview/components/shared/Highlight';
import { Tooltip } from '@pi-code/webview/components/shared/Tooltip';
import { useThrottledValue } from '@pi-code/webview/hooks/useThrottledValue';
import { useChatStore } from '@pi-code/webview/stores/useChatStore';

import type { ComponentProps, FC, MouseEvent, ReactNode } from 'react';
import type { Components } from 'react-markdown';
import type { SearchContext } from '@pi-code/webview/components/shared/Highlight';

type RehypePlugin = NonNullable<ComponentProps<typeof ReactMarkdown>['rehypePlugins']>[number];

const MARKDOWN_REFRESH_MS = 100;
const MARKDOWN_REFRESH_MAX_MS = 1000;
const MARKDOWN_REFRESH_MS_PER_KB = 22;

function markdownRefreshMs(markdown: string): number {
  const scaled = (markdown.length / 1024) * MARKDOWN_REFRESH_MS_PER_KB;
  return Math.min(MARKDOWN_REFRESH_MAX_MS, Math.max(MARKDOWN_REFRESH_MS, Math.round(scaled)));
}

interface MarkdownCodeNode {
  readonly type: 'code';
  lang?: string | null;
}

interface MarkdownGenericNode {
  readonly type: string;
  readonly lang?: string | null;
  readonly children?: Array<MarkdownCodeNode | MarkdownGenericNode>;
}

interface MarkdownRoot {
  readonly type: 'root';
  readonly children: Array<MarkdownCodeNode | MarkdownGenericNode>;
}

function parseFileUri(href: string): { filePath: string; line?: number } {
  let filePath = href.replace(/^file:\/\//, '');
  const match = filePath.match(/(.*):(\d+)(-\d+)?$/);
  let line: number | undefined;

  if (match) {
    filePath = match[1];
    line = parseInt(match[2], 10);
  }

  if (!filePath.startsWith('/') && !filePath.startsWith('./')) {
    filePath = './' + filePath;
  }

  return { filePath, line };
}

function extractCodeFromChildren(children: ReactNode): { codeString: string; className: string } {
  if (!children || typeof children !== 'object' || !('props' in children)) {
    return { codeString: '', className: '' };
  }

  const props = (children as { props?: { className?: string; children?: ReactNode } }).props || {};
  const className = props.className || '';
  const codeChildren = props.children;

  let codeString = '';
  if (typeof codeChildren === 'string') {
    codeString = codeChildren;
  } else if (Array.isArray(codeChildren)) {
    codeString = codeChildren.filter((child) => typeof child === 'string').join('');
  }

  return { codeString, className };
}

const MarkdownLink: FC<{ href?: string; children?: ReactNode }> = ({ href, children, ...props }) => {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (!href) return;
    const isLocalPath = href.startsWith('file://') || href.startsWith('/') || !href.includes('://');

    if (isLocalPath) {
      e.preventDefault();
      const { filePath, line } = parseFileUri(href);
      useChatStore.getState().send({ type: 'open_file', text: filePath, values: line !== undefined ? { line } : undefined });
    }
  };

  return (
    <a {...props} href={href} onClick={handleClick}>
      {children}
    </a>
  );
};

const MarkdownPre: FC<{ children?: ReactNode }> = ({ children }) => {
  const { codeString, className } = extractCodeFromChildren(children);

  if (className.includes('language-mermaid')) {
    return (
      <div className="my-4">
        <MermaidBlock code={codeString} />
      </div>
    );
  }

  const match = /language-(\w+)/.exec(className);
  const language = match ? match[1] : 'text';

  return (
    <div className="my-4">
      {/* An empty fence has no element to observe, so mounting the block only
          once it has content lets the viewport observer attach on first paint. */}
      {codeString && <CodeBlock source={codeString} language={language} />}
    </div>
  );
};

// Fenced code arrives with no language or with a filename suffix such as
// `ts.config.js`; shiki only knows the bare language.
const normalizeCodeLanguage: () => (tree: MarkdownRoot) => void = () => (tree) => {
  visit(tree, 'code', (node) => {
    if (!node.lang) {
      node.lang = 'text';
    } else if (node.lang.includes('.')) {
      node.lang = node.lang.split('.').pop() ?? 'text';
    }
  });
};

// react-markdown keys its parse on the plugin array identity, so this list is
// module-level: a fresh array per render would reparse every markdown block.
const REMARK_PLUGINS = [remarkGfm, remarkMath, normalizeCodeLanguage];

// Every value here is module scoped, so the object is built once. A fresh one
// per render would reparse every markdown block.
const MARKDOWN_COMPONENTS: Components = {
  table: ({ children, ...props }) => (
    <div className="table-wrapper">
      <table {...props}>{children}</table>
    </div>
  ),
  a: MarkdownLink,
  pre: MarkdownPre,
};

function createSearchHighlightPlugin(search: SearchContext | undefined): (() => (tree: unknown) => void) | undefined {
  if (!search?.query) return undefined;

  const query = search.query;

  return () => (tree: unknown) => {
    visit(tree as Parameters<typeof visit>[0], 'text', (node, key, parent) => {
      const text = (node as { value?: string }).value;
      if (!text || key === undefined) return;
      const parentNode = parent as { children: Array<Record<string, unknown>> } | undefined;
      if (!parentNode) return;

      const segments = splitOnOccurrences(text, query);
      if (segments.every((segment) => segment.matchIndex === null)) return;

      const newNodes: Array<Record<string, unknown>> = segments.map((segment) =>
        segment.matchIndex === null
          ? { type: 'text', value: segment.text }
          : {
              type: 'element',
              tagName: 'mark',
              properties: {
                className:
                  search.globalOffset + segment.matchIndex === search.activeIndex ? [SEARCH_HIT_CLASS, SEARCH_HIT_ACTIVE_CLASS] : [SEARCH_HIT_CLASS],
              },
              children: [{ type: 'text', value: segment.text }],
            },
      );

      const position = Number(key);
      parentNode.children.splice(position, 1, ...newNodes);
      return position + newNodes.length;
    });
  };
}

interface MarkdownProps {
  readonly markdown?: string;
  readonly search?: SearchContext;
}

export const Markdown = memo(({ markdown, search }: MarkdownProps) => {
  const throttledMarkdown = useThrottledValue(markdown ?? '', markdownRefreshMs(markdown ?? ''));
  const searchPlugin = useMemo(() => createSearchHighlightPlugin(search), [search?.query, search?.globalOffset, search?.activeIndex]);
  // Keyed on the throttled value, not the raw prop: a fresh plugin array per
  // streamed token would reparse even when the displayed text has not moved.
  const rehypePlugins = useMemo(() => {
    const plugins: RehypePlugin[] = [];
    // Katex only has work to do where the answer holds math, and the plugin
    // walks the whole tree to find it, so it is left out when there is none.
    if (throttledMarkdown.includes('$') || throttledMarkdown.includes('\\(')) plugins.push(rehypeKatex);
    if (searchPlugin) plugins.push(searchPlugin as RehypePlugin);
    return plugins;
  }, [throttledMarkdown, searchPlugin]);

  if (!markdown) return null;

  return (
    <div className="group relative w-full">
      <div className="break-words overflow-wrap-anywhere">
        <div className="prose-markdown select-text">
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={rehypePlugins} components={MARKDOWN_COMPONENTS}>
            {throttledMarkdown}
          </ReactMarkdown>
        </div>
      </div>
      <div className="hidden group-hover:block absolute -bottom-1 right-2 animate-fade-in rounded z-10">
        <Tooltip content="Copy as markdown" side="left">
          <CopyButton text={markdown} className="bg-vscode-editor-background transition-all duration-200" />
        </Tooltip>
      </div>
    </div>
  );
});
