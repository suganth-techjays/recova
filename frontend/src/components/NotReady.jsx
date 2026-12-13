import { Hourglass } from 'lucide-react'

export default function NotReady({ what = 'This view' }) {
  return (
    <div className="not-ready">
      <Hourglass />
      <div className="empty-title">{what} is not available on this server yet</div>
      <div className="small">It appears automatically once the backend exposes it.</div>
    </div>
  )
}
