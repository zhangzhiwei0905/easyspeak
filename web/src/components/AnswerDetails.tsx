import DoubleClickLookupText from './DoubleClickLookupText'

interface AnswerDetailsProps {
  meaning?: string | null
  explanation?: string | null
  hint?: string | null
}

/** Meaning is canonical target data, never inferred from an answer or distractor. */
export default function AnswerDetails({ meaning, explanation, hint }: AnswerDetailsProps) {
  const lines = [...new Set([meaning, explanation, hint].map((text) => text?.trim()).filter(Boolean))]
  return (
    <>
      {lines.map((text) => (
        <div key={text} className="feedback__sub">
          {/[A-Za-z]/.test(text!) ? <DoubleClickLookupText text={text!} /> : text}
        </div>
      ))}
    </>
  )
}
