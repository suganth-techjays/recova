import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { Empty } from '../components/ui'

export default function NotFound() {
  return (
    <div className="card" style={{ marginTop: 40 }}>
      <Empty icon={Compass} title="Page not found">
        <Link to="/" className="btn sm mt-8">Back to command center</Link>
      </Empty>
    </div>
  )
}
