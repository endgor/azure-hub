'use client';

import { useEffect, useRef } from 'react';

interface GuideContentProps {
  html: string;
}

const COPY_ICON = `<svg class="w-4 h-4 inline-block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path>
</svg>`;

const CHECK_ICON = `<svg class="w-4 h-4 inline-block" fill="none" stroke="currentColor" viewBox="0 0 24 24">
  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"></path>
</svg>`;

const MAX_CODE_HEIGHT = 400;

export default function GuideContent({ html }: GuideContentProps) {
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!contentRef.current) return;

    const codeBlocks = contentRef.current.querySelectorAll('pre');

    codeBlocks.forEach((pre) => {
      const actualHeight = pre.scrollHeight;
      const codeElement = pre.querySelector('code');
      const codeText = codeElement?.textContent || '';

      // Only show copy button for code blocks with a language class (actual code, not text examples)
      const hasLanguage = codeElement?.className?.includes('language-');

      // Create wrapper
      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrapper relative my-4';

      // Create container for pre
      const container = document.createElement('div');
      container.className = 'code-block-container relative';

      // Create copy button
      const copyButton = document.createElement('button');
      copyButton.className =
        'press absolute top-2.5 right-2.5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface-bg)] text-slate-500 shadow-soft-sm hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100';
      copyButton.innerHTML = COPY_ICON;
      copyButton.title = 'Copy code';

      copyButton.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(codeText);
          copyButton.innerHTML = CHECK_ICON;
          setTimeout(() => {
            copyButton.innerHTML = COPY_ICON;
          }, 2000);
        } catch {
          // Silently fail if clipboard is unavailable
        }
      });

      // Setup collapsible if needed
      const needsCollapse = actualHeight > MAX_CODE_HEIGHT;

      if (needsCollapse) {
        container.style.overflow = 'hidden';
        container.style.maxHeight = `${MAX_CODE_HEIGHT}px`;
        container.style.transition = 'max-height 0.3s ease';

        // Create toggle button
        const toggleButton = document.createElement('button');
        toggleButton.className =
          'press mt-2 rounded-full bg-[#0071e3]/[0.09] px-4 py-1.5 text-xs font-semibold text-[#0060c8] hover:bg-[#0071e3]/[0.15] dark:bg-[#0A84FF]/[0.16] dark:text-[#64b0ff]';
        toggleButton.textContent = '▼ Show more';
        toggleButton.setAttribute('aria-expanded', 'false');

        let isExpanded = false;

        toggleButton.addEventListener('click', () => {
          isExpanded = !isExpanded;
          container.style.maxHeight = isExpanded ? `${actualHeight}px` : `${MAX_CODE_HEIGHT}px`;
          toggleButton.textContent = isExpanded ? '▲ Show less' : '▼ Show more';
          toggleButton.setAttribute('aria-expanded', String(isExpanded));
        });

        wrapper.appendChild(toggleButton);
      }

      // Assemble DOM
      pre.parentNode?.replaceChild(wrapper, pre);
      wrapper.insertBefore(container, wrapper.firstChild);
      container.appendChild(pre);
      if (hasLanguage) {
        container.appendChild(copyButton);
      }

      // Reset pre styles
      pre.style.margin = '0';
      pre.style.borderRadius = '1rem';
    });
  }, [html]);

  return (
    <article
      ref={contentRef}
      className="guide-prose prose prose-slate max-w-none dark:prose-invert
        prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-slate-900 dark:prose-headings:text-slate-100
        prose-h1:text-2xl prose-h1:mb-4
        prose-h2:text-xl prose-h2:mt-8 prose-h2:mb-4
        prose-h3:text-lg prose-h3:mt-6 prose-h3:mb-3
        prose-p:text-slate-700 dark:prose-p:text-slate-300 prose-p:leading-7
        prose-a:text-[#0060c8] dark:prose-a:text-[#64b0ff] prose-a:font-semibold prose-a:no-underline hover:prose-a:underline
        prose-code:text-[#0060c8] dark:prose-code:text-[#7ab8ff] prose-code:bg-[#0071e3]/[0.07] dark:prose-code:bg-[#0A84FF]/[0.12] prose-code:px-1.5 prose-code:py-0.5 prose-code:rounded-md prose-code:text-[0.85em] prose-code:font-medium prose-code:before:content-[''] prose-code:after:content-['']
        prose-pre:bg-[var(--well-bg)] prose-pre:shadow-[var(--soft-inset)] prose-pre:text-slate-800 dark:prose-pre:text-slate-100
        prose-pre:prose-code:bg-transparent prose-pre:prose-code:p-0 prose-pre:prose-code:text-inherit
        prose-table:w-full prose-table:border-separate prose-table:border-spacing-0
        prose-th:bg-slate-900/[0.04] dark:prose-th:bg-white/[0.05] prose-th:px-4 prose-th:py-2.5 prose-th:text-left prose-th:text-xs prose-th:font-semibold prose-th:text-slate-600 dark:prose-th:text-slate-300
        prose-td:px-4 prose-td:py-3 prose-td:align-top prose-td:text-slate-700 dark:prose-td:text-slate-300 prose-td:border-b prose-td:border-slate-900/[0.06] dark:prose-td:border-white/[0.06]
        prose-ul:list-disc prose-ul:pl-6
        prose-ol:list-decimal prose-ol:pl-6
        prose-li:text-slate-600 dark:prose-li:text-slate-300
        prose-blockquote:rounded-2xl prose-blockquote:border-0 prose-blockquote:bg-[#0071e3]/[0.06] dark:prose-blockquote:bg-[#0A84FF]/[0.1] prose-blockquote:px-5 prose-blockquote:py-1 prose-blockquote:not-italic prose-blockquote:font-normal prose-blockquote:text-slate-700 dark:prose-blockquote:text-slate-300
        prose-img:rounded-2xl
        prose-strong:text-slate-900 dark:prose-strong:text-slate-100 prose-strong:font-semibold"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
