import type { InferInsertModel } from 'drizzle-orm';
import { eq, and, asc, desc, countDistinct, ilike } from 'drizzle-orm';
import { db, type QueryClient } from '../db/db.js';
import { uploaded_files } from '../db/schema.js';

type UploadData = InferInsertModel<typeof uploaded_files>;

export const UploadedFilesRepository = {
  //insert uploaded file to uploaded_files table
  async insertFileToDb(uploadData: UploadData, tx: QueryClient = db) {
    const [result] = await tx
      .insert(uploaded_files)
      .values(uploadData)
      .returning();
    return result;
  },

  //get document info (id, userId, title, storageKey, fileHash, mimeType, createdAt) by owner id
  async getDocInfoByOwner(
    userId: number,
    limit: number = 0,
    offset: number = 0,
    search?: string,
    type?: string,
    sort?: string,
  ) {
    return await db
      .select({
        id: uploaded_files.id,
        userId: uploaded_files.user_id,
        title: uploaded_files.filename,
        storageKey: uploaded_files.storage_key,
        fileHash: uploaded_files.file_hash,
        mimeType: uploaded_files.mime_type,
        createdAt: uploaded_files.created_at,
      })
      .from(uploaded_files)
      .where(
        and(
          eq(uploaded_files.user_id, userId),
          search ? ilike(uploaded_files.filename, `%${search}%`) : undefined,
          type ? ilike(uploaded_files.filename, `%.${type}`) : undefined,
        ),
      )
      .orderBy(
        sort === 'oldest'
          ? asc(uploaded_files.created_at)
          : desc(uploaded_files.created_at),
      )
      .limit(limit)
      .offset(offset);
  },

  // One document's storage info, scoped to its owner (download/delete).
  // Takes the document id FIRST (unlike getDocInfoByOwner, which is
  // owner-scoped list paging) so call sites can't mix the two up.
  async getDocStorageInfo(docId: number, userId: number) {
    const [row] = await db
      .select({
        id: uploaded_files.id,
        filename: uploaded_files.filename,
        mimeType: uploaded_files.mime_type,
        storageKey: uploaded_files.storage_key,
      })
      .from(uploaded_files)
      .where(
        and(eq(uploaded_files.id, docId), eq(uploaded_files.user_id, userId)),
      )
      .limit(1);
    return row;
  },

  async countDocumentsOwned(userId: number) {
    const [result] = await db
      .select({ totalDocuments: countDistinct(uploaded_files.id) ?? 0 })
      .from(uploaded_files)
      .where(eq(uploaded_files.user_id, userId));
    return result ? result.totalDocuments : 0;
  },

  //get documents id and extracted text by owner id
  async getDocIdAndTextByDocIdOwnerId(docId: number, userId: number) {
    const [row] = await db
      .select({
        id: uploaded_files.id,
        extracted_text: uploaded_files.extracted_text,
      })
      .from(uploaded_files)
      .where(
        and(
          eq(uploaded_files.id, docId),
          eq(uploaded_files.user_id, userId), // make sure current user owns the file
        ),
      );
    return row;
  },

  async isDocOwnedByOwnerId(docId: number, userId: number) {
    const ownerRecord = await db
      .select({ docId: uploaded_files.id })
      .from(uploaded_files)
      .where(
        and(eq(uploaded_files.id, docId), eq(uploaded_files.user_id, userId)),
      );
    return ownerRecord?.length > 0;
  },

  //delete documents by document id and owner id
  async deleteDocByDocIdOwnerId(docId: number, userId: number) {
    const [deleted] = await db
      .delete(uploaded_files)
      .where(
        and(eq(uploaded_files.id, docId), eq(uploaded_files.user_id, userId)),
      )
      .returning();

    return deleted;
  },
};
