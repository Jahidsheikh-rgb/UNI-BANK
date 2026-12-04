import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { GetObjectCommand, DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { env } from '../config/env.js'

// S3-compatible object storage (AWS S3, Cloudflare R2, MinIO…). Loaded only when STORAGE_DRIVER=s3.
// Downloads are served by short-lived signed URLs, so 100 MB PDFs never pass through the API process.
const client = new S3Client({
  region: env.S3_REGION,
  ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
  forcePathStyle: env.S3_FORCE_PATH_STYLE,
  credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
})
const Key = (name) => `papers/${name}`

export async function put(tmpPath, name) {
  const { size } = await stat(tmpPath)
  await client.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: Key(name), Body: createReadStream(tmpPath), ContentLength: size, ContentType: 'application/pdf' }))
}

export const remove = (name) => client.send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: Key(name) }))

export function presign(name, { download = false, filename = 'paper.pdf' } = {}) {
  return getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: Key(name),
      ResponseContentType: 'application/pdf',
      ResponseContentDisposition: `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
    }),
    { expiresIn: env.S3_PRESIGN_SECONDS },
  )
}
