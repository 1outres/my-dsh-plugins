export interface PaperReaderIconProps {
  readonly size?: number
  readonly active?: boolean
}

export function PaperReaderIcon({ size = 16 }: PaperReaderIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M8 4.2C6.6 3.2 4.6 2.8 2.5 3v9.3c2.1-.2 4.1.2 5.5 1.2 1.4-1 3.4-1.4 5.5-1.2V3c-2.1-.2-4.1.2-5.5 1.2Z" />
      <path d="M8 4.2v9.3" />
      <path d="M4.3 6h1.9M4.3 8.2h1.9M9.8 6h1.9M9.8 8.2h1.9" />
    </svg>
  )
}
