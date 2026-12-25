import { useEffect, useRef, type ReactNode } from 'react';

interface NoticeProps {
  tone?: 'error' | 'info';
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}

/** A message that screen readers announce, with a button for what to do next. */
export function Notice({ tone = 'error', children, action }: NoticeProps) {
  const notice = useRef<HTMLDivElement>(null);

  // On a phone an error can appear below the visible part of the page, so bring it into view.
  useEffect(() => {
    if (tone === 'error') notice.current?.scrollIntoView?.({ block: 'center' });
  }, [tone]);

  return (
    <div
      ref={notice}
      className={`notice notice-${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <p>{children}</p>
      {action && (
        <button type="button" className="button-small" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}
