// Render links in assistant replies and briefs as links, keeping all other content as plain React text.
export default function RichText({ text }) {
  const parts = text.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s]+|\*\*[^*]+\*\*)/gi)
  return parts.map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/i)
    const href = link ? link[2] : part.replace(/[.,;!?]+$/, '')
    return <span key={i}><a href={href} target="_blank" rel="noopener noreferrer">{link ? link[1] : href}</a>
      {!link && part.slice(href.length)}</span>
  })
}
