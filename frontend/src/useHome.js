import { usePolling } from './usePolling.js'

export function useHome() {
  const { data, error } = usePolling('/commands', 60000, 'kronik:integrations')
  return {
    availability: error || (data ? 'online' : 'checking'),
    cmdPills: data?.commands || [],
    homeActions: data?.homeActions || [],
  }
}
