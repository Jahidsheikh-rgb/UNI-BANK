import { Router } from 'express'
import { cached } from '../lib/cache.js'
import { Paper } from '../models/Paper.js'
import { User } from '../models/User.js'
import { optionalAuth } from '../middleware/auth.js'
import { leaderboardQuerySchema, parseOrThrow } from '../validators/paper.js'

const router = Router()

router.get('/stats', async (_req, res) => {
  const data = await cached('stats', 15_000, async () => {
    const [row] = await Paper.aggregate([
      { $match: { status: 'approved' } },
      { $group: { _id: null, papers: { $sum: 1 }, downloads: { $sum: '$downloads' }, contributors: { $addToSet: '$uploader.uid' } } },
      { $project: { _id: 0, papers: 1, downloads: 1, contributors: { $size: '$contributors' } } },
    ])
    return row ?? { papers: 0, downloads: 0, contributors: 0 }
  })
  res.set('Cache-Control', 'public, max-age=10')
  res.json({ success: true, data })
})

/**
 * Contribution score = 10 per published paper + 1 per download of your papers.
 * (This is separate from the spendable points wallet, so downloading never lowers your rank.)
 * The full ranking is cached; each response exposes only names + a per-request "you" marker.
 */
async function ranking(department) {
  return cached(`lb:${department ?? 'all'}`, 60_000, async () => {
    const rows = await Paper.aggregate([
      { $match: { status: 'approved', ...(department ? { department } : {}) } },
      { $group: { _id: '$uploader.uid', name: { $last: '$uploader.name' }, uploads: { $sum: 1 }, downloads: { $sum: '$downloads' } } },
      { $addFields: { score: { $add: [{ $multiply: ['$uploads', 10] }, '$downloads'] } } },
      { $sort: { score: -1, uploads: -1, _id: 1 } },
    ])
    // Only photos people chose to upload are shown publicly.
    const avatars = await User.find({ uid: { $in: rows.slice(0, 20).map((r) => r._id) } }).select('uid avatar').lean()
    const avatarOf = new Map(avatars.map((u) => [u.uid, u.avatar]))
    return rows.map((r, i) => ({ ...r, rank: i + 1, avatar: avatarOf.get(r._id) ?? null }))
  })
}

router.get('/leaderboard', optionalAuth, async (req, res) => {
  const { department } = parseOrThrow(leaderboardQuerySchema, req.query)
  const all = await ranking(department)

  const data = all.slice(0, 20).map((r) => ({
    rank: r.rank, name: r.name, avatar: r.avatar, uploads: r.uploads, downloads: r.downloads, score: r.score, isYou: !!req.user && req.user.uid === r._id,
  }))

  let me = null
  if (req.user) {
    const mine = all.find((r) => r._id === req.user.uid)
    me = {
      rank: mine?.rank ?? null, // null = hasn't published a paper yet
      total: all.length,
      name: req.user.name,
      avatar: req.user.profile.avatar ?? null,
      uploads: mine?.uploads ?? 0,
      downloads: mine?.downloads ?? 0,
      score: mine?.score ?? 0,
      points: req.user.profile.points, // wallet balance
    }
  }
  res.set('Cache-Control', 'private, no-cache')
  res.json({ success: true, data, me })
})

export default router
