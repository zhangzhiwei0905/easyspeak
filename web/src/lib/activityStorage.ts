/** Scope new durable activities by authenticated subject, never by the bearer token. */
export function activityStorageKey(name: string) {
  let subject = 'local'
  try {
    const encoded = localStorage.getItem('easyspeak_token')?.split('.')[1]
    if (encoded) subject = String(JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/'))).sub ?? 'local')
  } catch { /* Mock/legacy tokens have no locally readable subject. Server still owns identity. */ }
  return `easyspeak_activity:v2:${encodeURIComponent(subject)}:${name}`
}
