const labels = {
  created: 'Routine added', paused: 'Awaiting approval', error: 'Needs attention',
  sent: 'Sent by iMessage', skipped: 'Skipped', unchanged: 'No changes',
}

export function statusLabel({ source, status }) {
  return labels[status] || ({ brief: 'Brief', rec_watch: 'Ticket watch', dream: 'Overnight' })[source] || ''
}

export function needsAttention(item) {
  return item.status === 'error' || item.status === 'paused'
}

export function activityResults(items, filter, query, attention) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  const matches = items.filter(item => {
    if (filter !== 'All' && (filter === 'Overnight') !== (item.source === 'dream')) return false
    if (!terms[0]) return true
    const text = [item.title, item.text, statusLabel(item)].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  const issues = matches.filter(needsAttention)
  return { visible: attention ? issues : matches, issueCount: issues.length }
}
