import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

// Shared pieces of the table pages, in the site's own visual language (tokens from index.css).

type Variant = 'primary' | 'outline' | 'quiet';

export function Button({ variant = 'primary', busy, className = '', children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-brand text-on-brand hover:brightness-95',
    outline: 'border border-line text-ink hover:border-brand',
    quiet: 'text-muted hover:text-ink',
  };
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full px-6 text-[14px] font-semibold transition-[filter,border-color,color,opacity] duration-200 disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
    >
      {busy && <span aria-hidden className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

/** Product photo; the Café Noir mark on the site's background colour when there is none or it fails. */
export function ProductImage({ src, alt, className = '' }: { src: string | null | undefined; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`flex items-center justify-center bg-section ${className}`} aria-hidden>
        <img src="/logo-icon.png" alt="" className="h-1/3 max-h-12 w-auto opacity-70 dark:hidden" />
        <img src="/logo-icon-dark.png" alt="" className="hidden h-1/3 max-h-12 w-auto opacity-70 dark:block" />
      </div>
    );
  }
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(true)} className={`object-cover ${className}`} />;
}

/** Bottom sheet on phones, centred panel on larger screens (native <dialog>). */
export function Sheet({ open, onClose, label, children, footer }: { open: boolean; onClose: () => void; label: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = prev;
    };
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="dialog-pop m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-hidden rounded-t-3xl border border-line bg-page p-0 text-ink shadow-2xl backdrop:bg-black/55 backdrop:backdrop-blur-sm sm:m-auto sm:max-w-lg sm:rounded-3xl"
    >
      {open && (
        <div className="flex max-h-[92dvh] flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <p className="font-serif text-xl">{label}</p>
            <button type="button" onClick={onClose} aria-label="Fermer" className="flex h-10 w-10 items-center justify-center rounded-full border border-line text-muted hover:text-ink">
              <X size={17} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
          {footer && <div className="border-t border-line px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function Notice({ tone = 'neutral', children }: { tone?: 'neutral' | 'error' | 'success'; children: ReactNode }) {
  const styles = {
    neutral: 'border-line bg-section text-muted',
    error: 'border-red-300/60 bg-red-50 text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200',
    success: 'border-brand/40 bg-brand/10 text-ink',
  };
  return <p role={tone === 'error' ? 'alert' : 'status'} className={`rounded-2xl border px-4 py-3 text-[14px] leading-relaxed ${styles[tone]}`}>{children}</p>;
}

export function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="font-serif text-[1.75rem] leading-tight text-ink">{children}</h2>
      {hint && <p className="mt-1 text-[14px] text-muted">{hint}</p>}
    </div>
  );
}
