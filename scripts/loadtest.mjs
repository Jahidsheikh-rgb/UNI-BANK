// Tiny load tester (no dependencies):   node scripts/loadtest.mjs [url] [concurrency] [seconds]
//   npm run loadtest -- http://localhost:5000/api/v1/questions 200 15
// Prints requests/second and latency percentiles. Measure against a staging copy that resembles production.
const url = process.argv[2] || 'http://localhost:5000/api/v1/questions?limit=12'
const concurrency = Number(process.argv[3] || 100)
const seconds = Number(process.argv[4] || 10)

const lat = []
let ok = 0
let bad = 0
const stopAt = Date.now() + seconds * 1000

async function worker() {
  while (Date.now() < stopAt) {
    const t0 = performance.now()
    try {
      const r = await fetch(url)
      await r.arrayBuffer()
      r.ok ? ok++ : bad++
    } catch {
      bad++
    }
    lat.push(performance.now() - t0)
  }
}

console.log(`GET ${url}\n${concurrency} concurrent connections for ${seconds}s…`)
const started = performance.now()
await Promise.all(Array.from({ length: concurrency }, worker))
const secs = (performance.now() - started) / 1000
lat.sort((a, b) => a - b)
const p = (q) => lat[Math.min(lat.length - 1, Math.floor(lat.length * q))] ?? 0
console.log(`requests: ${ok + bad} (${bad} failed) → ${((ok + bad) / secs).toFixed(0)} req/s`)
console.log(`latency ms: p50 ${p(0.5).toFixed(1)} · p90 ${p(0.9).toFixed(1)} · p99 ${p(0.99).toFixed(1)} · max ${p(1).toFixed(1)}`)
console.log('Note: this includes your machine and network. Server-side time is in each response\'s Server-Timing header.')
