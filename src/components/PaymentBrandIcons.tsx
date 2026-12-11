import type { SVGProps } from 'react';

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

/**
 * Crisp geometric bKash origami bird brand mark (#E2136E).
 */
export function BkashBrandIcon({ size = 24, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <rect width="36" height="36" rx="9" fill="#E2136E" />
      <path d="M9.5 11.2L17.4 12.6L14.2 19.6L9.5 11.2Z" fill="#FFFFFF" fillOpacity="0.96" />
      <path d="M17.4 12.6L26.2 17.5L14.2 19.6L17.4 12.6Z" fill="#FFD1E6" />
      <path d="M14.2 19.6L26.2 17.5L21.8 23.8L14.2 19.6Z" fill="#FFFFFF" />
      <path d="M14.2 19.6L21.8 23.8L12.6 25.8L14.2 19.6Z" fill="#F8A5CB" />
      <path d="M26.2 17.5L29 16.5L27.2 19.3L26.2 17.5Z" fill="#FFFFFF" />
    </svg>
  );
}

/**
 * Crisp Nagad flame/emblem brand mark (#ED1C24 -> #F7941D).
 */
export function NagadBrandIcon({ size = 24, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <defs>
        <linearGradient id="nagad-grad" x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ED1C24" />
          <stop offset="100%" stopColor="#F7941D" />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="9" fill="url(#nagad-grad)" />
      <circle cx="18" cy="19.5" r="7.5" fill="#FFFFFF" fillOpacity="0.18" />
      <path
        d="M18.6 8.2C15.1 11.2 13.4 14.3 13.9 17.5C12.7 16.5 12.2 15.1 12.4 13.5C10.5 15.6 9.8 18.6 10.9 21.5C12 24.4 14.8 26.4 18 26.4C22.4 26.4 25.7 22.9 25.7 18.7C25.7 14.3 22.4 11 18.6 8.2Z"
        fill="#FFFFFF"
      />
      <path
        d="M18.2 15.2C16.7 16.9 16.1 18.7 16.6 20.5C17 21.9 18.3 22.8 19.7 22.6C21.3 22.4 22.4 20.9 22.1 19.2C21.8 17.6 20.3 16.4 18.2 15.2Z"
        fill="#F25C19"
      />
    </svg>
  );
}

/**
 * SSLCommerz / Local Cards & Banking brand mark.
 */
export function SslCommerzBrandIcon({ size = 24, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <rect width="36" height="36" rx="9" fill="#1D4ED8" />
      <path
        d="M18 8.5L26 12V18.2C26 22.9 22.5 26.6 18 28C13.5 26.6 10 22.9 10 18.2V12L18 8.5Z"
        fill="#FFFFFF"
        fillOpacity="0.16"
        stroke="#FFFFFF"
        strokeWidth="1.8"
      />
      <path
        d="M14.5 18.3L16.9 20.7L21.8 15.8"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * International Card / Stripe brand mark.
 */
export function CardGatewayBrandIcon({ size = 24, className = '', ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <rect width="36" height="36" rx="9" fill="#4F46E5" />
      <rect
        x="8"
        y="12"
        width="20"
        height="13"
        rx="2.5"
        stroke="#FFFFFF"
        strokeWidth="1.8"
        fill="#FFFFFF"
        fillOpacity="0.12"
      />
      <path d="M8 16.2H28" stroke="#FFFFFF" strokeWidth="1.8" />
      <rect x="11" y="19.5" width="5.5" height="2.2" rx="1" fill="#FFFFFF" />
    </svg>
  );
}
