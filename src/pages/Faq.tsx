import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Navbar } from '../components/Navbar'
import './pages.css'

const filters = ['All', 'Pricing & costs', 'Privacy & safety', 'Posting & AI Import'] as const

const questions = [
  {
    category: 'Pricing & costs',
    title: 'What is GharJanaHai, and do you charge brokerage or book rooms?',
    answer: <p>GharJanaHai aggregates listings for rooms, flats and PGs. We charge no brokerage and never handle tokens, deposits or bookings. Arrange visits and payments directly with the person who posted the listing.</p>,
  },
  {
    category: 'Pricing & costs',
    title: 'How does the honest-cost breakdown work?',
    answer: <>
      <dl className="ed-page-costs">
        <div><dt>Monthly all-in</dt><dd>Rent and recurring charges such as maintenance, Wi-Fi and electricity.</dd></div>
        <div><dt>Move-in cash</dt><dd>Deposit and other upfront costs such as setup fees or disclosed brokerage.</dd></div>
      </dl>
      <p>Unquoted charges appear as <span className="ed-page-tag">Unknown</span>. Ask the poster about them before you visit.</p>
    </>,
  },
  {
    category: 'Posting & AI Import',
    title: 'Why do listings expire after 14 days?',
    answer: <p>Listings expire after 14 days unless the poster confirms they’re still available. A listing you saved stays in My Hunt as a snapshot.</p>,
  },
  {
    category: 'Privacy & safety',
    title: 'Who can see my phone number when I post?',
    answer: <p>People interested in your room or flat search send a private intro. Your contact details are shared with them only after you approve their request.</p>,
  },
  {
    category: 'Privacy & safety',
    title: 'How are brokers handled?',
    answer: <p>Explore shows direct listings by default. Broker listings are labelled and appear when you turn on <strong>Show brokers</strong>.</p>,
  },
  {
    category: 'Posting & AI Import',
    title: 'Can I use AI Import outside Pune?',
    answer: <p>Yes. Paste a listing link or text, or upload a screenshot from any Indian city. AI Import creates an entry in your private My Hunt with the same cost breakdown.</p>,
  },
  {
    category: 'Privacy & safety',
    title: 'How can an owner or portal request instant removal?',
    answer: <p>Send the listing link and tell us whether you’re the owner or the source portal. The <Link to="/support">Support page</Link> has a removal template you can copy.</p>,
  },
] as const

export function Faq() {
  const [filter, setFilter] = useState<(typeof filters)[number]>('All')
  const visible = questions.filter((question) => filter === 'All' || question.category === filter)

  return <div className="ed-page-root">
    <Navbar surface="app" />
    <main className="ed-page-frame ed-page-faq">
      <div className="ed-page-faq-intro">
        <p className="ed-page-eyebrow">FAQ</p>
        <h1>Before you <span className="ed-page-underline">pack a bag</span>.</h1>
        <p>What to know before you browse, post or save a place.</p>
        <div className="ed-page-actions" role="group" aria-label="Filter questions">
          {filters.map((name) => <button key={name} type="button" className="ed-page-pill"
            aria-pressed={filter === name} onClick={() => setFilter(name)}>{name}</button>)}
        </div>
        <p className="ed-page-count" role="status">{visible.length} questions</p>
      </div>
      <div>
        <div className="ed-page-ledger">
          {visible.map((question) => <details key={question.title}>
            <summary>
              <span className="ed-page-number" aria-hidden="true">{String(questions.indexOf(question) + 1).padStart(2, '0')}</span>
              <span>{question.title}</span>
              <span className="ed-page-toggle" aria-hidden="true" />
            </summary>
            <div className="ed-page-answer">{question.answer}</div>
          </details>)}
        </div>
        <p className="ed-page-handoff">Still have a question? <Link to="/support">Contact support</Link></p>
      </div>
    </main>
  </div>
}

