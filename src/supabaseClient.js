
import { createClient } from '@supabase/supabase-js'
import { serverClock } from './togetherMode.js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// Every answer's Date header tells Together Mode how far this device's clock is from the server's.
const timedFetch = async (input, init) => {
  const sentAt = Date.now()
  const response = await fetch(input, init)
  serverClock.observe(Date.parse(response.headers.get('date')), sentAt, Date.now(), 1000)
  return response
}

export const supabase = createClient(supabaseUrl, supabaseKey, { global: { fetch: timedFetch } })
