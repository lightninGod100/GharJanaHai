export function loadExplore() {
  return import('./Discovery').then(module => ({ default: module.Discovery }))
}

export function prefetchExplore() {
  void loadExplore().catch(() => {
    // The route's error boundary handles failures if the user navigates there.
  })
}
