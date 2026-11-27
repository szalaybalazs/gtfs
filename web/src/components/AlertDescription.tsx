/**
 * An alert's text laid out as a notice (as iOS AlertDescription): paragraphs with air between them, and bullets
 * with a hanging indent, so wrapped lines align with the text.
 */
export default function AlertDescription({ text }: { text: string }) {
  const blocks: { bullet: boolean; text: string }[] = []
  let open = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const bullet = /^[-*•–] +(.*)$/.exec(line)
    if (!line) open = false
    else if (bullet) {
      blocks.push({ bullet: true, text: bullet[1] })
      open = false
    } else if (open) blocks[blocks.length - 1].text += ` ${line}`
    else {
      blocks.push({ bullet: false, text: line })
      open = true
    }
  }
  return (
    <div className="space-y-3.5 text-[17px] leading-relaxed">
      {blocks.map((b, i) =>
        b.bullet ? (
          <div key={i} className="flex gap-2.5 pl-1">
            <span aria-hidden className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-secondary" />
            <p className="min-w-0 flex-1">{b.text}</p>
          </div>
        ) : (
          <p key={i}>{b.text}</p>
        ),
      )}
    </div>
  )
}
