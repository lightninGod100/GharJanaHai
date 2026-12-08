import { Link, Route, Routes } from 'react-router-dom'
import { Discovery } from './discover/Discovery'
import { ListingDetail } from './discover/ListingDetail'

export default function App() {
  return (
      <Routes>
        <Route path="/" element={<Discovery />} />
        <Route path="/listing/:id" element={<ListingDetail kind="vacancy" />} />
        <Route path="/place/:id" element={<ListingDetail kind="place" />} />
        <Route
          path="*"
          element={
            <main>
              <h1>Page not found</h1>
              <Link to="/">Back to GharJanaHai</Link>
            </main>
          }
        />
      </Routes>
  )
}
