import { Link } from 'react-router-dom';

const VARIANT_CLASSES = {
  primary:
    'bg-emerald-800 text-white border border-emerald-700/70 hover:bg-emerald-700 active:bg-emerald-900',
  secondary:
    'bg-zinc-900 text-zinc-100 border border-zinc-700 hover:bg-zinc-800 hover:border-zinc-600',
  outline:
    'bg-transparent text-zinc-200 border border-zinc-700 hover:border-zinc-500 hover:text-white',
  ghost: 'bg-transparent text-zinc-300 border border-transparent hover:bg-zinc-800/70 hover:text-white',
};

const SIZE_CLASSES = {
  sm: 'px-3.5 py-1.5 text-sm',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-2.5 text-base',
};

export default function Button({
  children,
  to,
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}) {
  const classes = [
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors duration-150',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0f0d]',
    'disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
    VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary,
    SIZE_CLASSES[size] || SIZE_CLASSES.md,
    className,
  ].join(' ');

  if (to) {
    return (
      <Link to={to} className={classes} {...props}>
        {children}
      </Link>
    );
  }

  return (
    <button type={type} className={classes} {...props}>
      {children}
    </button>
  );
}
