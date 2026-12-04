import { Router } from 'express'
import { cached } from '../lib/cache.js'
import { TeamMember, teamToPublic } from '../models/Staff.js'

const router = Router()

// Public "meet the team" list for the About page.
router.get('/', async (_req, res) => {
  const data = await cached('team', 60_000, async () => {
    const rows = await TeamMember.find().sort({ order: 1, name: 1 }).lean()
    return rows.map(teamToPublic)
  })
  res.set('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=600')
  res.json({ success: true, data })
})

export default router
