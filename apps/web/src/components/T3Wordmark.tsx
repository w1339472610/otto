import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="26 30 76 68" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M32 30H75.2C77.9 30 79.2 33.2 77.3 35.1L63.8 48.6C62.9 49.5 61.7 50 60.4 50H32C28.7 50 26 47.3 26 44V36C26 32.7 28.7 30 32 30Z"
        fill="currentColor"
      />
      <path
        d="M92.6 30H96C99.3 30 102 32.7 102 36V44C102 47.3 99.3 50 96 50H76.8C74.1 50 72.8 46.8 74.7 44.9L87.5 32.1Q89.6 30 92.6 30Z"
        fill="currentColor"
        fillOpacity={0.45}
      />
      <rect x="54" y="56" width="20" height="42" rx="6" fill="currentColor" />
    </svg>
  );
}
