import express from 'express';
import { verifyToken } from '../middlewares/auth.middleware.js';
import { verifyTeacher } from '../middlewares/teacherAuthz.middleware.js';
import { userBasedRateLimiter } from '../middlewares/userBasedRateLimiter.middleware.js';
import { UploadedFilesRepository } from '../repository/UploadedFilesRepository.js';
import {
  BUCKET_NAME,
  getCommand,
  b2,
  delCommand,
} from '../lib/bucketClient.js';

const router = express.Router();

router.use(verifyToken, verifyTeacher);

// Fallback half of the Content-Disposition header: HTTP headers must be
// ASCII, so non-ASCII bytes become '_' (the UTF-8 form rides in filename*).
function asciiFilename(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
}

router.get('/', userBasedRateLimiter(5, 50), async (req, res, next) => {
  const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  const MAX_LIMIT = 100;

  const search =
    typeof req.query.search === 'string' ? req.query.search : undefined;
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  const sort = typeof req.query.sort === 'string' ? req.query.sort : undefined;

  if (
    !Number.isInteger(limit) ||
    !Number.isInteger(offset) ||
    limit < 1 ||
    offset < 0 ||
    limit > MAX_LIMIT
  ) {
    return res
      .status(400)
      .json({ success: false, message: 'Invalid pagination parameters' });
  }

  try {
    //get all documents by user ID
    const documents = await UploadedFilesRepository.getDocInfoByOwner(
      req.user.id,
      limit,
      offset,
      search,
      type,
      sort,
    );
    const totalDocuments = await UploadedFilesRepository.countDocumentsOwned(
      req.user.id,
    );
    return res.status(200).json({ documents: documents, totalDocuments });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', userBasedRateLimiter(60, 60), async (req, res, next) => {
  // express puts params under the name in the route; here it's "id" not "docId"
  const docIdNum = Number(req.params.id);
  if (!docIdNum) {
    return res.status(400).json({ error: 'documentId required' });
  }
  try {
    const row = await UploadedFilesRepository.getDocIdAndTextByDocIdOwnerId(
      docIdNum,
      req.user.id,
    );

    if (!row) {
      return res.status(404).json({ error: 'document not found' });
    }

    return res
      .status(200)
      .json({ success: true, id: row.id, content: row.extracted_text });
  } catch (err) {
    return next(err);
  }
});

router.get(
  '/:id/download',
  userBasedRateLimiter(10, 10),
  async (req, res, next) => {
    const docIdNum = Number(req.params.id);
    if (!docIdNum) {
      return res.status(400).json({ error: 'document ID is required' });
    }
    try {
      const row = await UploadedFilesRepository.getDocStorageInfo(
        docIdNum,
        req.user.id,
      );

      if (!row) {
        return res.status(404).json({ error: 'document not found' });
      }

      const command = getCommand({
        Bucket: BUCKET_NAME,
        Key: row.storageKey,
      });

      const fileBlob = await b2.send(command);

      if (!fileBlob.Body) {
        return res.status(404).json({ error: 'file content not found' });
      }

      // Buffered (not streamed) on purpose: uploads are capped at 5 MB and
      // buffering lets every failure still answer with a JSON error.
      const bytes = Buffer.from(await fileBlob.Body.transformToByteArray());

      const contentType =
        row.mimeType || fileBlob.ContentType || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      // The viewer reads the body via fetch; `inline` also keeps a direct
      // browser open rendering in-tab. Non-ASCII names go in filename*.
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${asciiFilename(row.filename)}"; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
      );

      return res.status(200).send(bytes);
    } catch (err) {
      return next(err);
    }
  },
);

router.delete('/:id', userBasedRateLimiter(3, 10), async (req, res, next) => {
  const docIdNum = Number(req.params.id);

  if (!docIdNum) {
    return res
      .status(400)
      .json({ success: false, message: 'Document ID is required' });
  }
  try {
    const row = await UploadedFilesRepository.getDocStorageInfo(
      docIdNum,
      req.user.id,
    );

    if (!row)
      return res
        .status(404)
        .json({ success: false, message: 'Document not found' });

    const command = delCommand({ Bucket: BUCKET_NAME, Key: row.storageKey });
    await b2.send(command);

    await UploadedFilesRepository.deleteDocByDocIdOwnerId(
      docIdNum,
      req.user.id,
    );

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
});

export default router;
