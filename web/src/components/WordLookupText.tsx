import { Fragment, type MouseEvent } from 'react'

const TOKEN_RE = /([A-Za-z][A-Za-z'’-]*)/g

export default function WordLookupText({
  text,
  onLookup,
  className,
}: {
  text: string
  onLookup: (word: string, event: MouseEvent<HTMLButtonElement>) => void
  className?: string
}) {
  const parts = text.split(TOKEN_RE)
  return (
    <span className={className}>
      {parts.map((part, index) => /^[A-Za-z][A-Za-z'’-]{0,31}$/.test(part)
        ? (
          <button
            key={`${part}-${index}`}
            type="button"
            className="word-lookup"
            onClick={(event) => onLookup(part.toLowerCase().replace(/’/g, "'"), event)}
          >
            {part}
          </button>
        )
        : <Fragment key={`${part}-${index}`}>{part}</Fragment>)}
    </span>
  )
}
