import { useState, type ReactNode } from 'react';

export function LibraryGroup({ title, count, reveal = false, children }: { title: string; count: number; reveal?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  if (!count) return null;
  return <section className="library-group">
    {reveal ? <div className="library-group-heading"><span>{title}</span><small>{count}</small></div> :
      <button className="library-group-heading" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" /></svg><span>{title}</span><small>{count}</small>
      </button>}
    {(reveal || open) && <div className="library-group-items">{children}</div>}
  </section>;
}
