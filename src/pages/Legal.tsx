import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ProtectedLink } from '../auth/ProtectedLink'
import { Navbar } from '../components/Navbar'
import './pages.css'

function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="ed-page-root ed-page-legal-root">
      <title>{`${title} | GharJanaHai`}</title>
      <Navbar surface="app" />
      <main className="ed-page-frame">
        <article className="ed-page-legal">
          <header><h1>{title}</h1><p>{intro}</p></header>
          {children}
        </article>
      </main>
    </div>
  )
}

export function Terms() {
  return (
    <LegalPage title="Terms & Conditions" intro="These terms apply when you browse, post or use account features on GharJanaHai.">
      <section>
        <h2>How GharJanaHai works</h2>
        <p>We help you discover rentals and flatmates, compare costs and manage a personal shortlist. Listings can come from users or public sources. GharJanaHai does not act as your broker, verify every listing, arrange bookings or collect rent, deposits or booking fees. Third parties may quote their own charges, including brokerage.</p>
      </section>
      <section>
        <h2>Before you visit or pay</h2>
        <p>Confirm availability, location, full charges and house rules with the poster. Prices, commute estimates, map pins and AI-extracted details can be incomplete or inaccurate. Visit in person, verify the poster's authority to rent the property and review the agreement before paying. You make rental agreements directly with the relevant parties.</p>
      </section>
      <section>
        <h2>Your account and posts</h2>
        <p>Use an account you control. Post accurate information and only share photos, text or contact details you have permission to use. You keep ownership of your content and give us permission to store and display it as needed to provide the feature you choose, such as publishing your room or storing a private import.</p>
        <p>Do not impersonate others, post misleading listings, harass users, collect contact details in bulk or use the service for spam or unlawful activity. We may remove or restrict listings and accounts that break these rules or pose a safety risk.</p>
      </section>
      <section>
        <h2>Reporting and removal</h2>
        <p>Use the listing’s report action or <Link to="/support">contact support</Link> to flag a scam, wrong information or content you want removed. Include the listing URL and explain your connection to the listing when requesting removal.</p>
      </section>
      <section>
        <h2>Changes and your rights</h2>
        <p>We may update these terms as the service changes and will post the updated version here. Any rights you have under applicable law still apply. See our <Link to="/privacy">Privacy Policy</Link> for how we handle personal data.</p>
      </section>
    </LegalPage>
  )
}

export function Privacy() {
  return (
    <LegalPage title="Privacy Policy" intro="This policy explains what GharJanaHai collects, why we use it and what you can control.">
      <section>
        <h2>What we collect and why</h2>
        <p>When you sign in with Google, we receive account details such as your name, email and profile photo to create your account and keep you signed in. We store the information you enter in My Hunt, including saved homes, notes and imports, to make it available to you across sessions.</p>
        <p>If you post, request an introduction, join a waitlist or contact support, we use the details you submit to provide that feature or respond to you. We also record product events such as page visits and listing saves to understand usage. Waitlist abuse protection uses an identifier derived from the visitor’s IP address to limit repeated submissions.</p>
      </section>
      <section>
        <h2>What other people can see</h2>
        <p>My Hunt entries and notes are private by default. If you choose to submit an import for public sharing, we review the listing details before publication. Your private notes and hunt status stay private. Room and flat-search posts show the details you choose to publish. In the private intro flow, contact details are shared with the person whose request you approve.</p>
        <p>Public listings may include information sourced from other sites. If your information appears in a listing, you can ask us to correct or remove it through <Link to="/support">Support</Link>.</p>
      </section>
      <section>
        <h2>Service providers and external links</h2>
        <p>Supabase supports sign-in, database storage and private uploads. The site requests map tiles from OpenFreeMap. Google handles Google sign-in. We use browser storage for session and site settings.</p>
        <p>If you choose AI extraction, we send the selected listing text or image to OpenAI to return structured fields. Separate provider retention rules apply. You can enter the details manually instead. Original listing sites and other external services apply their own privacy policies when you visit them.</p>
        <p>We may disclose information if required by law.</p>
      </section>
      <section>
        <h2>How long we keep data</h2>
        <p>Private import images are accessible in the app for up to seven days. Deleting an image blocks access, and scheduled cleanup removes the stored file. Saved listing details and notes can remain in My Hunt after the source image expires. Other records are kept as needed to provide the service, handle support or safety issues and meet legal obligations.</p>
      </section>
      <section>
        <h2>Your choices and privacy requests</h2>
        <p>Use <ProtectedLink to="/account">Account</ProtectedLink> to update your profile or delete your account. You can manage your saved entries in <ProtectedLink to="/hunt">My Hunt</ProtectedLink> and unpublish your room under <ProtectedLink to="/requests">My listings</ProtectedLink>.</p>
        <p>To ask about your data, request access, correction or deletion, withdraw consent where applicable, or raise a privacy concern, visit <Link to="/support">Support</Link> or email <a href="mailto:support@kakshulabs.com">support@kakshulabs.com</a>. We may ask for enough information to verify the request.</p>
      </section>
    </LegalPage>
  )
}
