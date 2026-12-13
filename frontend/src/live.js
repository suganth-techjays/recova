// One shared, auto-reconnecting WebSocket to /ws/events.
import { wsUrl } from './api'

const listeners = new Set()
const statusListeners = new Set()
let socket = null
let retry = 0
let timer = null
let connected = false

function setConnected(v) {
  connected = v
  statusListeners.forEach((fn) => fn(v))
}

function connect() {
  if (socket || typeof window === 'undefined') return
  try {
    socket = new WebSocket(wsUrl('/ws/events'))
  } catch {
    schedule()
    return
  }
  socket.onopen = () => {
    retry = 0
    setConnected(true)
  }
  socket.onmessage = (e) => {
    let msg
    try { msg = JSON.parse(e.data) } catch { return }
    listeners.forEach((fn) => {
      try { fn(msg) } catch (err) { console.error(err) }
    })
  }
  socket.onclose = () => {
    socket = null
    setConnected(false)
    schedule()
  }
  socket.onerror = () => socket?.close()
}

function schedule() {
  clearTimeout(timer)
  retry = Math.min(retry + 1, 6)
  timer = setTimeout(connect, 500 * 2 ** retry)
}

export function subscribe(fn) {
  listeners.add(fn)
  connect()
  return () => listeners.delete(fn)
}

export function onConnection(fn) {
  statusListeners.add(fn)
  fn(connected)
  connect()
  return () => statusListeners.delete(fn)
}
