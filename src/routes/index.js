import { Router } from 'express'
import admin from './admin.js'
import ai from './ai.js'
import auth from './auth.js'
import avatars from './avatars.js'
import me from './me.js'
import papers from './papers.js'
import pub from './public.js'
import resources from './resources.js'
import staff from './staff.js'
import team from './team.js'

const router = Router()
router.use('/questions', papers)
router.use('/resources', resources)
router.use('/admin', admin)
router.use('/staff', staff)
router.use('/team', team)
router.use('/ai', ai)
router.use('/me', me)
router.use('/auth', auth)
router.use('/avatars', avatars)
router.use('/', pub)
export default router
