import { Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { ToastProvider } from './components/ui'
import CommandCenter from './pages/CommandCenter'
import Studio from './pages/Studio'
import Campaigns from './pages/Campaigns'
import Borrowers from './pages/Borrowers'
import BorrowerDetail from './pages/BorrowerDetail'
import Calls from './pages/Calls'
import CallDetail from './pages/CallDetail'
import Compliance from './pages/Compliance'
import Resolutions from './pages/Resolutions'
import Rules from './pages/Rules'
import Connectors from './pages/Connectors'
import NotFound from './pages/NotFound'
import Supervisor from './pages/Supervisor'
import Knowledge from './pages/Knowledge'
import Impact from './pages/Impact'
import Insights from './pages/Insights'
import PhoneApp from './pages/PhoneApp'

export default function App() {
  return (
    <ToastProvider>
      <Routes>
        <Route path="m" element={<PhoneApp />} />
        <Route element={<Layout />}>
          <Route index element={<CommandCenter />} />
          <Route path="studio" element={<Studio />} />
          <Route path="studio/:borrowerId" element={<Studio />} />
          <Route path="campaigns" element={<Campaigns />} />
          <Route path="borrowers" element={<Borrowers />} />
          <Route path="borrowers/:id" element={<BorrowerDetail />} />
          <Route path="calls" element={<Calls />} />
          <Route path="calls/:id" element={<CallDetail />} />
          <Route path="compliance" element={<Compliance />} />
          <Route path="resolutions" element={<Resolutions />} />
          <Route path="rules" element={<Rules />} />
          <Route path="connectors" element={<Connectors />} />
          <Route path="supervisor" element={<Supervisor />} />
          <Route path="knowledge" element={<Knowledge />} />
          <Route path="impact" element={<Impact />} />
          <Route path="insights" element={<Insights />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </ToastProvider>
  )
}
