import { useState, type ReactNode } from 'react';

export function LibraryGroup({ title, count, reveal = false, children }: { title: string; count: number; reveal?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return <section className="library-group">
    <button className="library-group-heading" aria-expanded={reveal || open} onClick={() => setOpen(!open)}>
      <span aria-hidden="true">{reveal || open ? '⌄' : '›'}</span><span>{title}</span><small>{count}</small>
    </button>
    {(reveal || open) && <div className="library-group-items">{children}</div>}
  </section>;
}
