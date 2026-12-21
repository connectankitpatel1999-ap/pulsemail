import React, { useId } from 'react';

export type LogoVariant = 'full' | 'icon-only' | 'wordmark' | 'horizontal';
export type LogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | number;

/**
 * PulseMail Logo Component — Geometric P + Pulse Wave
 *
 * Variants:
 * - 'full': Icon with #146c70 -> #4c438b gradient rounded background (default)
 * - 'icon-only': Standalone P + pulse glyph without background box
 * - 'wordmark': Gradient icon + "PulseMail" text
 * - 'horizontal': Gradient icon + "PulseMail" + "In-House Mailer" tagline
 */
interface LogoProps {
  variant?: LogoVariant;
  size?: LogoSize;
  className?: string;
  'aria-label'?: string;
  'aria-hidden'?: boolean;
}

const SIZE_MAP: Record<string, number> = {
  xs: 16,
  sm: 24,
  md: 32,
  lg: 40,
  xl: 48,
};

const getSize = (size: LogoSize): number => {
  if (typeof size === 'number') return size;
  return SIZE_MAP[size] ?? 32;
};

const P_LETTER_PATH =
  'M7.5 9.2C7.5 8.26 8.26 7.5 9.2 7.5H16C19.5 7.5 22 9.6 22 13C22 16.4 19.5 18.5 16 18.5H11.4V23.3C11.4 23.96 10.86 24.5 10.2 24.5H8.7C8.04 24.5 7.5 23.96 7.5 23.3V9.2ZM11.4 10.7V15.3H15.7C17.4 15.3 18.4 14.4 18.4 13C18.4 11.6 17.4 10.7 15.7 10.7H11.4Z';

const PULSE_WAVE_PATH = 'M13.8 22.4H16L17.6 19.8L19.5 24.7L21.1 21.4L22.2 22.4H24.5';

const LogoIconFull = ({ size }: { size: number }) => {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#146c70" />
          <stop offset="100%" stopColor="#4c438b" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="7" fill={`url(#${gradId})`} />
      <path fillRule="evenodd" clipRule="evenodd" d={P_LETTER_PATH} fill="white" />
      <path
        d={PULSE_WAVE_PATH}
        stroke="white"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
};

const LogoIconOnly = ({ size, color }: { size: number; color?: string }) => {
  const gradId = useId();
  const fill = color ?? `url(#${gradId})`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      {!color && (
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#146c70" />
            <stop offset="100%" stopColor="#4c438b" />
          </linearGradient>
        </defs>
      )}
      <path fillRule="evenodd" clipRule="evenodd" d={P_LETTER_PATH} fill={fill} />
      <path
        d={PULSE_WAVE_PATH}
        stroke={fill}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
};

export const LogoIconWhite = ({ size }: { size: number }) => (
  <LogoIconOnly size={size} color="white" />
);

export const LogoIconTeal = ({ size }: { size: number }) => (
  <LogoIconOnly size={size} color="#146c70" />
);

export const Logo: React.FC<LogoProps> = ({
  variant = 'full',
  size = 'md',
  className = '',
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
}) => {
  const pixelSize = getSize(size);
  const hasVisibleText = variant === 'wordmark' || variant === 'horizontal';

  const gapStyles: Record<LogoVariant, string> = {
    full: '',
    'icon-only': '',
    wordmark: 'gap-2',
    horizontal: 'gap-2.5',
  };

  return (
    <span
      className={`inline-flex items-center ${gapStyles[variant]} ${className}`.trim()}
      role={!hasVisibleText && !ariaHidden ? 'img' : undefined}
      aria-label={!hasVisibleText && !ariaHidden ? ariaLabel || 'PulseMail' : undefined}
      aria-hidden={ariaHidden}
    >
      {variant === 'icon-only' ? <LogoIconOnly size={pixelSize} /> : <LogoIconFull size={pixelSize} />}
      {hasVisibleText && (
        <span className="inline-flex flex-col leading-tight">
          <span className="text-sm font-semibold text-slate-900">PulseMail</span>
          {variant === 'horizontal' && (
            <span className="text-xs text-slate-500">In-House Mailer</span>
          )}
        </span>
      )}
    </span>
  );
};

export const LogoFull = (props: Omit<LogoProps, 'variant'>) => <Logo variant="full" {...props} />;
export const LogoIcon = (props: Omit<LogoProps, 'variant'>) => <Logo variant="icon-only" {...props} />;
export const LogoWordmark = (props: Omit<LogoProps, 'variant'>) => <Logo variant="wordmark" {...props} />;
export const LogoHorizontal = (props: Omit<LogoProps, 'variant'>) => <Logo variant="horizontal" {...props} />;

export default Logo;
