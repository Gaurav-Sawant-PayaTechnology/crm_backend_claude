// module.js (ESM)
// Full migration module: logs (per-file + single ZIP), photos->WebP, MSSQL updates, timezone-aware crons.

import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { PassThrough } from 'stream';
import archiver from 'archiver';
import sharp from 'sharp';
import { EventEmitter } from 'events';
import sql from 'mssql';
import 'dotenv/config';

// Optional: raise listener limit in dev to avoid noisy warnings
try {
  if (process.env.NODE_ENV !== 'production') {
    EventEmitter.defaultMaxListeners = Math.max(30, EventEmitter.defaultMaxListeners || 10);
  }
} catch (err) {
  console.warn('Could not set EventEmitter.defaultMaxListeners:', err.message);
}

// ================= AWS S3 Config =================
const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_RNL_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_RNL_SECRET_ACCESS_KEY,
  },
});

const bucketName = process.env.AWS_RNL_BUCKET;
const S3_REGION = process.env.AWS_REGION || 'ap-south-1';
const baseS3Url = `https://${bucketName}.s3.${S3_REGION}.amazonaws.com/`;

// ================= Local Folders =================
// const logsDir = process.env.LOGS_DIR || '/home/ubuntu/logs';
const logsDir = process.env.LOGS_DIR
  ? path.resolve(process.cwd(), process.env.LOGS_DIR)
  : path.resolve(process.cwd(), 'logs');
const photosDir = process.env.PHOTOS_DIR || 'uploads';

// ================= Helpers =================
export const getAllFiles = (dirPath, arrayOfFiles = []) => {
  if (!fs.existsSync(dirPath)) return arrayOfFiles;
  const files = fs.readdirSync(dirPath);
  for (const file of files) {
    const filePath = path.join(dirPath, file);
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      getAllFiles(filePath, arrayOfFiles);
    } else {
      arrayOfFiles.push(filePath);
    }
  }
  return arrayOfFiles;
};

export const detectContentTypeByExt = (ext) => {
  const m = {
    '.log': 'text/plain',
    '.txt': 'text/plain',
    '.json': 'application/json',
    '.csv': 'text/csv',
    '.gz': 'application/gzip',
    '.zip': 'application/zip',
  };
  return m[ext?.toLowerCase()] || 'application/octet-stream';
};

// ================= Logs: Per-file Upload =================
export const migrateLogs = async () => {
  try {
    if (!fs.existsSync(logsDir)) {
      console.log('[migrateLogs] Logs directory does not exist.');
      return;
    }

    const files = getAllFiles(logsDir);
    if (files.length === 0) {
      console.log('[migrateLogs] No log files found.');
      return;
    }

    const uploadPromises = files.map(async (filePath) => {
      const rel = path.relative(logsDir, filePath); // preserve structure
      try {
        const fileBuffer = fs.readFileSync(filePath);
        const ext = path.extname(rel) || '.txt';
        const contentType = detectContentTypeByExt(ext);
        const s3Key = `logs/${rel.replace(/\\/g, '/')}`;

        await s3Client.send(
          new PutObjectCommand({
            Bucket: bucketName,
            Key: s3Key,
            Body: fileBuffer,
            ContentType: contentType,
          })
        );

        console.log(`[migrateLogs] Uploaded ${rel} -> s3://${bucketName}/${s3Key}`);
        // file.unlik is related to deleting local file after upload
        // Optional: delete local file
        // fs.unlinkSync(filePath);
      } catch (err) {
        console.error(`[migrateLogs] Error processing ${filePath}:`, err.message);
      }
    });

    await Promise.all(uploadPromises);
    console.log('[migrateLogs] Per-file log upload completed.');
  } catch (err) {
    console.error('[migrateLogs] Migration error:', err.message || err);
  }
};

// ================= Logs: Upload ALL as single ZIP =================
export const uploadAllLogsAsArchive = async () => {
  try {
    if (!fs.existsSync(logsDir)) {
      console.log('[uploadAllLogsAsArchive] Logs directory does not exist.');
      return;
    }

    const files = getAllFiles(logsDir);
    if (files.length === 0) {
      console.log('[uploadAllLogsAsArchive] No log files found to archive.');
      return;
    }

    const timestamp = new Date().toISOString().replace(/[-:T]/g, '').replace(/\..+/, '');
    const zipName = `all-logs-${timestamp}.zip`;
    const s3Key = `logs/${zipName}`;

    const pass = new PassThrough();
    const uploadPromise = s3Client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: s3Key,
        Body: pass,
        ContentType: 'application/zip',
      })
    );

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('warning', (err) =>
      console.warn('[uploadAllLogsAsArchive] Archive warning:', err.message)
    );
    archive.on('error', (err) => {
      console.error('[uploadAllLogsAsArchive] Archive error:', err.message);
      throw err;
    });

    archive.pipe(pass);
    archive.directory(logsDir, false); // keep structure without top-level folder
    await archive.finalize(); // starts streaming
    await uploadPromise; // wait for S3 completion

    const s3Url = `${baseS3Url}${s3Key}`;
    console.log(`[uploadAllLogsAsArchive] Uploaded ZIP to S3: ${s3Url}`);

    // Optional: delete local files after success
    // files.forEach((f) => fs.unlinkSync(f));

    return s3Url;
  } catch (err) {
    console.error('[uploadAllLogsAsArchive] Error:', err.message || err);
    throw err;
  }
};

// ================= DB Update (MSSQL) =================
let poolPromise = null;
// try {
//   // Adjust path if needed; your db module should export { helpDeskPool }
//   const dbMod = await import('../db.js'); // if your file is .cjs, use '../db.cjs'
//   const { helpDeskPool } = dbMod;
//   poolPromise = helpDeskPool.connect();
// } catch (e) {
//   console.warn('[DB] Pool not configured here. Ensure poolPromise is set up in your project.');
// }

// export const updateDatabase = async (table, id, s3Url, columnName) => {
//   if (!poolPromise) {
//     console.warn('[DB] Skipping DB update because poolPromise is not configured.');
//     return;
//   }
//   try {
//     const pool = await poolPromise;
//     await pool
//       .request()
//       .input('id', sql.Int, id)
//       .input('s3Url', sql.NVarChar, s3Url)
//       .query(`UPDATE ${table} SET ${columnName} = @s3Url WHERE id = @id`);

//     console.log(`[DB] Updated ${table} id=${id}: set ${columnName}=${s3Url}`);
//   } catch (err) {
//     console.error('[DB] Update error:', err.message);
//   }
// };

// // ================= Photos Migration =================
// export const migratePhotos = async () => {
//   try {
//     if (!fs.existsSync(photosDir)) {
//       console.log('[migratePhotos] Photos directory does not exist.');
//       return;
//     }

//     const files = getAllFiles(photosDir);
//     if (files.length === 0) {
//       console.log('[migratePhotos] No photo files found.');
//       return;
//     }

//     // NOTE: Replace hard-coded IDs with your own mapping/extraction logic.
//     for (const filePath of files) {
//       const fileName = path.basename(filePath);
//       if (fileName.includes('panDocument')) {
//         const s3Url = await uploadPhotoToS3Webp(filePath);
//         if (s3Url) await updateDatabase('sign_up_customers', 1, s3Url, 'panDocument');
//       } else if (fileName.includes('index2Document')) {
//         const s3Url = await uploadPhotoToS3Webp(filePath);
//         if (s3Url) await updateDatabase('sign_up_customers', 1, s3Url, 'index2Document');
//       } else if (fileName.includes('bankProofImage')) {
//         const s3Url = await uploadPhotoToS3Webp(filePath);
//         if (s3Url) await updateDatabase('customer_bank_verification', 1, s3Url, 'bank_proof_image');
//       }
//     }

//     console.log('[migratePhotos] Photos migration completed.');
//   } catch (err) {
//     console.error('[migratePhotos] Error:', err.message || err);
//   }
// };

// If you had an isLikelyImage before, replace it with this:
const IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.tif',
  '.tiff',
  '.bmp',
  '.heic',
  '.heif',
]);
const isImageExt = (ext) => IMAGE_EXTS.has(ext?.toLowerCase());
const isPdfExt = (ext) => ext?.toLowerCase() === '.pdf';

function isLikelyImageOrPdf(fileName) {
  const ext = path.extname(fileName)?.toLowerCase();
  return isImageExt(ext) || isPdfExt(ext);
}

// function getTopLevelFiles(dir) {
//   if (!fs.existsSync(dir)) return [];
//   const entries = fs.readdirSync(dir, { withFileTypes: true });
//   return entries.filter((d) => d.isFile()).map((d) => path.join(dir, d.name));
// }

// export const uploadPhotoToS3Webp = async (filePath, panNumber) => {
//   const originalName = path.basename(filePath);

//   // Rename file: PAN_originalname.webp
//   const newFileName = `${panNumber}_${originalName.replace(path.extname(originalName), '.webp')}`;

//   const s3Key = `uploads/${newFileName}`;

//   try {
//     const webpBuffer = await sharp(filePath).webp({ quality: 80 }).toBuffer();

//     await s3
//       .upload({
//         Bucket: bucketName,
//         Key: s3Key,
//         Body: webpBuffer,
//         ContentType: 'image/webp',
//       })
//       .promise();

//     const s3Url = `${s3Key}`;
//     console.log(`[uploadPhotoToS3Webp] Uploaded -> ${s3Url}`);

//     fs.unlinkSync(filePath);

//     return s3Url;
//   } catch (err) {
//     console.error(`[uploadPhotoToS3Webp] Error:`, err.message);
//     return null;
//   }
// };

// === Migrate only TOP-LEVEL files from `uploads/` ===

export const uploadPhotoToS3Webp = async (filePath, panNumber) => {
  const originalName = path.basename(filePath);
  const ext = path.extname(originalName)?.toLowerCase();

  // Determine the file name based on the file type
  let fileName;
  if (isPdfExt(ext)) {
    // For PDFs, keep the original extension
    fileName = `${panNumber}_${originalName.replace(ext, '.pdf')}`;
  } else if (isImageExt(ext)) {
    // For images, convert to .webp
    fileName = `${panNumber}_${originalName.replace(ext, '.webp')}`;
  } else {
    console.warn(`[uploadFileToS3] Skipping unsupported file: ${originalName}`);
    return null;
  }

  // const isImage = isImageExt(ext);
  const isPdf = isPdfExt(ext);

  let s3Key, contentType, body;

  try {
    if (isPdf) {
      // Keep original name but ensure .pdf extension; upload under docs/
      const safeName = fileName.replace(/\\/g, '/');
      s3Key = `uploads/docs/${safeName}`; // PDFs go under docs/
      contentType = 'application/pdf';
      body = fs.createReadStream(filePath); // Stream PDFs
    } else {
      // Convert images to WebP and upload under photos/
      const base = path.basename(fileName, ext);
      s3Key = `uploads/photos/${base}.webp`; // Upload images as WebP under photos/
      contentType = 'image/webp';
      const webpBuffer = await sharp(filePath).webp({ quality: 80 }).toBuffer();
      body = webpBuffer;
    }

    // Upload the file to S3
    await s3Client.send(
      new PutObjectCommand({
        Bucket: bucketName,
        Key: s3Key,
        Body: body,
        ContentType: contentType,
      })
    );

    const s3Url = `${s3Key}`;
    console.log(`[uploadPhotoToS3Webp] Uploaded ${fileName} -> ${s3Url}`);

    // Delete local file after *successful* upload
    try {
      fs.unlinkSync(filePath);
      console.log(`[uploadPhotoToS3Webp] Deleted local file: ${fileName}`);
    } catch (delErr) {
      console.warn(`[uploadPhotoToS3Webp] Could not delete local ${fileName}: ${delErr.message}`);
    }

    return s3Url;
  } catch (err) {
    console.error(`[uploadPhotoToS3Webp] Error uploading ${fileName}:`, err.message);
    return null;
  }
};

// export const uploadPhotoToS3WebpBank = async (filePath, baseIdentifier, customFolder = null) => {
//   const ext = path.extname(filePath)?.toLowerCase();
//   const isImage = isImageExt(ext);
//   const isPdf = isPdfExt(ext);

//   if (!isImage && !isPdf) {
//     console.error(`Unsupported file type: ${ext}`);
//     if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
//     return null;
//   }

//   let s3Key, contentType, body;

//   try {
//     if (isPdf) {
//       s3Key = customFolder ? `${customFolder}/${baseIdentifier}.pdf` : `${baseIdentifier}.pdf`;
//       contentType = 'application/pdf';
//       // For PDFs, we create a stream
//       body = fs.createReadStream(filePath);
//     } else {
//       // It's an image - Convert to WebP buffer
//       s3Key = customFolder ? `${customFolder}/${baseIdentifier}.webp` : `${baseIdentifier}.webp`;
//       contentType = 'image/webp';

//       // We read the file into a Buffer immediately so Sharp releases the file handle
//       const fileBuffer = fs.readFileSync(filePath);
//       body = await sharp(fileBuffer).webp({ quality: 80 }).toBuffer();
//     }

//     // Wait for the upload to finish completely
//     await s3
//       .upload({
//         Bucket: bucketName,
//         Key: s3Key,
//         Body: body,
//         ContentType: contentType,
//       })
//       .promise();

//     // SUCCESS: The upload is done, now we can safely delete
//     if (fs.existsSync(filePath)) {
//       try {
//         fs.unlinkSync(filePath);
//       } catch (unlinkError) {
//         console.warn(
//           'Could not delete temp file immediately, it might be locked:',
//           unlinkError.message
//         );
//       }
//     }

//     return s3Key;
//   } catch (err) {
//     console.error(`[uploadPhotoToS3Webp] Error:`, err.message);
//     // Even if S3 fails, try to clean up the temp file
//     if (fs.existsSync(filePath)) {
//       try {
//         fs.unlinkSync(filePath);
//       } catch (e) {
//         console.warn('Could not delete temp file after error:', e.message);
//       }
//     }
//     return null;
//   }
// };

// export const uploadPhotoToS3WebpBank = async (file, baseIdentifier, customFolder = null) => {
//   const ext = path.extname(file.name)?.toLowerCase();
//   const isImage = isImageExt(ext);
//   const isPdf = isPdfExt(ext);

//   // Convert base64 data to Buffer immediately
//   const fileBuffer = Buffer.from(file.data, 'base64');

//   let s3Key, contentType, body;

//   try {
//     if (isPdf) {
//       s3Key = `${customFolder || ''}/${baseIdentifier}.pdf`.replace(/^\//, '');
//       contentType = 'application/pdf';
//       body = fileBuffer; // S3 accept buffers directly
//     } else if (isImage) {
//       s3Key = `${customFolder || ''}/${baseIdentifier}.webp`.replace(/^\//, '');
//       contentType = 'image/webp';
//       // Process image using Sharp from the buffer
//       body = await sharp(fileBuffer).webp({ quality: 80 }).toBuffer();
//     } else {
//       throw new Error(`Unsupported file type: ${ext}`);
//     }

//     await s3.upload({
//       Bucket: bucketName,
//       Key: s3Key,
//       Body: body,
//       ContentType: contentType,
//     }).promise();

//     return s3Key;
//   } catch (err) {
//     console.error(`[uploadPhotoToS3Webp] Error:`, err.message);
//     return null;
//   }
// };
import crypto from 'crypto';
export function generateUniqueImageId() {
  return crypto.randomBytes(16).toString('hex');
}
export const uploadPhotoToS3WebpBank = async (files, userId, customFolder = 'bank-images') => {
  // 1. Map each file to a processing + upload Promise
  const uploadPromises = files.map(async (file) => {
    try {
      const ext = path.extname(file.name)?.toLowerCase();
      const isImage = isImageExt(ext);
      const isPdf = isPdfExt(ext);

      if (!isImage && !isPdf) throw new Error(`Unsupported type: ${ext}`);

      // Generate unique identifiers for this specific file
      const uniqueId = generateUniqueImageId();
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const baseIdentifier = `bankProof_${userId}_${timestamp}_${uniqueId}`;

      const fileBuffer = Buffer.from(file.data, 'base64');
      let s3Key, contentType, body;

      if (isPdf) {
        s3Key = `${customFolder}/${baseIdentifier}.pdf`;
        contentType = 'application/pdf';
        body = fileBuffer;
      } else {
        s3Key = `${customFolder}/${baseIdentifier}.webp`;
        contentType = 'image/webp';
        // Convert image to WebP buffer in memory
        body = await sharp(fileBuffer).webp({ quality: 80 }).toBuffer();
      }

      // Upload to S3
      await s3Client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: s3Key,
          Body: body,
          ContentType: contentType,
        })
      );

      return {
        originalName: file.name,
        dbKey: path.basename(s3Key),
      };
    } catch (err) {
      console.error(`File processing failed for ${file.name}:`, err.message);
      return null; // Return null so one failure doesn't stop the whole batch
    }
  });

  // 2. Execute all uploads in parallel
  const results = await Promise.all(uploadPromises);

  // 3. Filter out any that failed (nulls)
  return results.filter((result) => result !== null);
};
export const migratePhotos = async () => {
  console.log('=== Inside migratePhotos ===');
  try {
    if (!fs.existsSync(photosDir)) {
      console.log(`[migratePhotos] Photos directory does not exist: ${photosDir}`);
      throw new Error('Photos directory does not exist.');
    }

    console.log(`[migratePhotos] Scanning ${photosDir} for likely image files...`);
    const files = fs.readdirSync(photosDir).filter(isLikelyImageOrPdf);
    // const files = getTopLevelFiles(photosDir).filter(isLikelyImage);

    console.log(`[migratePhotos] Found ${files.length} likely image files in ${photosDir}`);

    if (files.length === 0) {
      console.log('[migratePhotos] No photo files found in top-level of uploads/.');
      return;
    }

    // Upload all files concurrently using Promise.all
    const uploadPromises = files.map((filePath) => {
      const fullPath = path.join(photosDir, filePath);
      return uploadPhotoToS3Webp(fullPath); // Initiate upload for each file
    });

    // Wait for all uploads to finish
    const results = await Promise.all(uploadPromises);

    console.log('[migratePhotos] Photos migration completed.');
    return results; // Return results if needed
  } catch (err) {
    console.error('[migratePhotos] Error during migration:', err.message || err);
    throw err;
  }
};

export const updateDatabase = async (table, id, s3Url, columnName) => {
  if (!poolPromise) {
    console.warn('[DB] Skipping DB update because poolPromise is not configured.');
    return;
  }
  try {
    const pool = await poolPromise;
    await pool
      .request()
      .input('id', sql.Int, id)
      .input('s3Url', sql.NVarChar, s3Url)
      .query(`UPDATE ${table} SET ${columnName} = @s3Url WHERE id = @id`);

    console.log(`[DB] Updated ${table} id=${id}: set ${columnName}=${s3Url}`);
  } catch (err) {
    console.error('[DB] Update error:', err.message);
  }
};

cron.schedule(
  '00 18 * * *',
  async () => {
    console.log('[CRON] Logs per-photos migration started');
    try {
      // await migratePhotos();
      console.log('[CRON] Logs per-photos migration completed');
    } catch (err) {
      console.error('[CRON] Logs per-photos migration failed:', err);
    }
  },
  {
    timezone: 'Asia/Kolkata', // Set the timezone to Asia/Kolkata
  }
);
