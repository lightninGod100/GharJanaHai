import { Link, Route, Routes } from 'react-router-dom'

export default function App() {
  return (
    <main>
      <Routes>
        <Route path="/" element={<h1>GharJanaHai</h1>} />
        <Route
          path="*"
          element={
            <>
              <h1>Page not found</h1>
              <Link to="/">Back to GharJanaHai</Link>
            </>
          }
        />
      </Routes>
    </main>
  )
}
