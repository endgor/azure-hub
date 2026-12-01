'use client';

import { useState, useEffect } from 'react';
import type { GuideHeading } from '@/types/guide';

interface GuideTOCProps {
  headings: GuideHeading[];
}

export default function GuideTOC({ headings }: GuideTOCProps) {
  const [activeId, setActiveId] = useState('');

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
          }
        }
      },
      { rootMargin: '-80px 0px -70% 0px', threshold: 0 }
    );

    for (const heading of headings) {
      const el = document.getElementById(heading.id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings]);

  if (headings.length < 3) return null;

  return (
    <nav aria-label="Table of contents" className="hidden h-full xl:block">
      <div className="surface sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto p-3">
        <p className="px-3 pb-2 pt-2 text-sm font-bold text-slate-900 dark:text-slate-100">
          On this page
        </p>
        <ul className="space-y-0.5 text-[13px]">
          {headings.map((heading) => (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById(heading.id)?.scrollIntoView({ behavior: 'smooth' });
                  setActiveId(heading.id);
                }}
                className={`block rounded-xl py-1.5 pr-3 leading-snug transition-colors duration-200 ${
                  heading.level === 3 ? 'pl-6' : 'pl-3 font-medium'
                } ${
                  activeId === heading.id
                    ? 'bg-[#0071e3]/[0.08] text-[#0060c8] dark:bg-[#0A84FF]/[0.14] dark:text-[#5aa9ff]'
                    : 'text-slate-500 hover:bg-slate-900/[0.04] hover:text-slate-800 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-200'
                }`}
              >
                {heading.text}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}
