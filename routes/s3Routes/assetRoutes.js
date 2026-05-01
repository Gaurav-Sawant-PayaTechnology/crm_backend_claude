import express from 'express';
import { getAllPhotos, getPhotoByKeyAPI } from '../../controllers/S3Controllers/assetFuntions.js';

const router = express.Router();

router.get('/getAllPhotos', getAllPhotos);
router.get('/:key', getPhotoByKeyAPI);

export default router;
