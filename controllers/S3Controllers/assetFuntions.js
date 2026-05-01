// controllers/photoController.js
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import dotenv from 'dotenv';
dotenv.config();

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

// === Get all images from S3 photos folder ===
export const getAllPhotos = async (req, res) => {
  try {
    const data = await s3Client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: 'uploads/',
      })
    );
    if (!data.Contents || data.Contents.length === 0) {
      return res.status(404).json({ message: 'No images found' });
    }

    // Create URLs
    const photos = data.Contents.map((item) => ({
      key: item.Key,
      url: `${baseS3Url}${item.Key}`,
      size: item.Size,
      lastModified: item.LastModified,
    }));

    return res.status(200).json({ count: photos.length, photos });
  } catch (err) {
    console.error('[getAllPhotos] Error fetching photos:', err.message);
    res.status(500).json({ error: err.message });
  }
};

export const getPhotoByKey = async (key, disposition = 'inline') => {
  try {
    // if (!key) throw new Error('Key is required');
    if (!key) {
      console.log('Key is required');
      return null;
    }

    let normalizedKey = key.replace(/\\/g, '/').trim();

    // Always ensure uploads/
    if (!normalizedKey.startsWith('uploads/')) {
      normalizedKey = `uploads/${normalizedKey}`;
    }

    const filename = normalizedKey.split('/').pop();

    let responseHeaders = {
      ResponseContentDisposition: `${disposition}; filename="${filename}"`,
    };

    // PDF special handling
    if (filename?.toLowerCase().endsWith('.pdf')) {
      responseHeaders.ResponseContentType = 'application/pdf';
    }

    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: normalizedKey,
      ...responseHeaders,
    });

    const url = await getSignedUrl(s3Client, command, { expiresIn: 60 * 5 });

    return url;
  } catch (err) {
    console.error('[getPhotoByKey] Error:', err);
    throw err;
  }
};

export const getAllBankImages = async (req, res) => {
  try {
    const data = s3Client.send(
      new ListObjectsV2Command({
        Bucket: bucketName,
        Prefix: 'bank-images/',
      })
    );
    if (!data.Contents || data.Contents.length === 0) {
      return res.status(404).json({ message: 'No images found' });
    }

    // Create URLs
    const photos = data.Contents.map((item) => ({
      key: item.Key,
      url: `${baseS3Url}${item.Key}`,
      size: item.Size,
      lastModified: item.LastModified,
    }));

    return res.status(200).json({ count: photos.length, photos });
  } catch (err) {
    console.error('[getAllPhotos] Error fetching photos:', err.message);
    res.status(500).json({ error: err.message });
  }
};

// export const getBankImagesByKey = async (key, disposition = 'inline') => {
//   try {
//     if (!key) throw new Error('Key is required');

//     let normalizedKey = key.replace(/\\/g, '/').trim();

//     // Always ensure uploads/
//     if (!normalizedKey.startsWith('bank-images/')) {
//       normalizedKey = `bank-images/${normalizedKey}`;
//     }

//     const filename = normalizedKey.split('/').pop();

//     let responseHeaders = {
//       ResponseContentDisposition: `${disposition}; filename="${filename}"`,
//     };

//     // PDF special handling
//     if (filename?.toLowerCase().endsWith('.pdf')) {
//       responseHeaders.ResponseContentType = 'application/pdf';
//     }

//     const url = s3.getSignedUrl('getObject', {
//       Bucket: bucketName,
//       Key: normalizedKey,
//       Expires: 60 * 5,
//       ...responseHeaders,
//     });

//     return url;
//   } catch (err) {
//     console.error('[getPhotoByKey] Error:', err);
//     throw err;
//   }
// };

// Controller to fetch the photo by key and return the signed URL

export const getBankImagesByKey = async (key, disposition = 'inline') => {
  try {
    if (!key) throw new Error('Key is required');

    let normalizedKey = key.replace(/\\/g, '/').trim();
    const filename = normalizedKey.split('/').pop();

    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: normalizedKey,
      ResponseContentDisposition: `${disposition}; filename="${filename}"`,
    });

    const url = await getSignedUrl(s3Client, command, { expiresIn: 60 * 5 });

    return url;
  } catch (err) {
    console.error('[getPhotoByKey] Error:', err);
    throw err;
  }
};

export const getPhotoByKeyAPI = async (req, res) => {
  try {
    let { key } = req.params; // Expect "uploads/<filename>.webp"
    if (!key) return res.status(400).json({ error: 'Key parameter is required' });

    let baseURL = baseS3Url; // Base URL for the S3 bucket

    // If the key contains the base URL, slice it off to get the correct file path
    if (key.startsWith(baseURL)) {
      key = key.slice(baseURL.length); // Slice off the base URL part
    }

    // Ensure the key points to the 'uploads/' folder
    const s3Key = `uploads/${key}`; // Correctly formatted key for S3

    const command = new GetObjectCommand({
      Bucket: bucketName,
      Key: s3Key,
    });

    const url = await getSignedUrl(s3Client, command, { expiresIn: 60 * 5 });
    res.status(200).json({ key: s3Key, url }); // Return the signed URL
  } catch (err) {
    console.error('[getPhotoByKey] Error:', err.message);
    res.status(500).json({ error: err.message });
  }
};
