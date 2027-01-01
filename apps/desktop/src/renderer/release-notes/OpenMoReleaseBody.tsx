import type { Root, RootContent } from 'mdast';
import { memo } from 'react';
import Markdown from 'react-markdown';

function isChecksumList(block: RootContent | undefined): boolean {
  return block?.type === 'code' && block.value.trim().split(/\r?\n/).every(
    line => /^[a-f\d]{64}\s+\S/i.test(line),
  );
}

function formatReleaseNotes() {
  return (tree: Root) => {
    tree.children = tree.children.filter((block, index, blocks) => {
      if (block.type === 'heading') {
        const title = block.children.length === 1 && block.children[0].type === 'text'
          ? block.children[0].value.trim() : '';
        if (index === 0 && /^OpenMo v?\d+\.\d+\.\d+(?: 桌面版)?$/i.test(title)) return false;
        if (/^SHA-?256(?: Checksums?)?$/i.test(title) && isChecksumList(blocks[index + 1])) return false;
        block.depth = 3;
      }
      if (block.type === 'paragraph' && block.children.length >= 3) {
        return !block.children.every((child, i) => i % 2 === 0
          ? child.type === 'link'
          : child.type === 'text' && /^[·|]$/.test(child.value.trim()),
        );
      }
      return !isChecksumList(block);
    });
  };
}

const allowedElements = ['h3', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'pre', 'br'];

export const OpenMoReleaseBody = memo(function OpenMoReleaseBody({ text }: { text: string }) {
  return (
    <div className="space-y-2 text-sm leading-[1.7] text-[var(--msg-assistant-text)] [overflow-wrap:anywhere]">
      <Markdown
        remarkPlugins={[formatReleaseNotes]}
        allowedElements={allowedElements}
        unwrapDisallowed
        skipHtml
        components={{
          h3: ({ children }) => <h3 className="pt-2 text-15 font-medium first:pt-0">{children}</h3>,
          p: ({ children }) => <p className="whitespace-pre-line">{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1.5 pl-5">{children}</ul>,
          ol: ({ children, start }) => <ol className="list-decimal space-y-1.5 pl-5" start={start}>{children}</ol>,
          pre: ({ children }) => <pre className="whitespace-pre-wrap">{children}</pre>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
});
