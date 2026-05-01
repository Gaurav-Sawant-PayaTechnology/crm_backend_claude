import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import fsp from 'fs/promises';
import sharp from 'sharp';
import { createCanvas } from 'canvas';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');

async function convertPdfToImages(pdfPath, outputDir, projectId) {
  fs.mkdirSync(outputDir, { recursive: true });
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const pdf = await pdfjsLib.getDocument({ data }).promise;

  const imagePaths = [];

  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    const viewport = page.getViewport({ scale: 2.0 });

    const canvas = createCanvas(viewport.width, viewport.height);
    const context = canvas.getContext('2d');

    const renderContext = {
      canvasContext: context,
      viewport: viewport,
    };

    await page.render(renderContext).promise;

    const pngBuffer = canvas.toBuffer('image/png');
    const outputWebp = path.join(outputDir, `${projectId}_${i + 1}.webp`);

    await sharp(pngBuffer).webp({ quality: 80 }).toFile(outputWebp);
    imagePaths.push(outputWebp.replace(/\\/g, '/'));
  }

  await fsp.unlink(pdfPath);
  return imagePaths;
}

// Set up multer storage for uploading images
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let uploadDir = 'uploads/upcoming_projects';

    if (file.mimetype === 'application/pdf') {
      uploadDir = path.join(uploadDir, 'pdfs');
    } else {
      uploadDir = path.join(uploadDir, 'images');
    }

    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const fileName = `project_${Date.now()}${ext}`;
    cb(null, fileName);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPG, JPEG, PNG, WEBP and PDF allowed.'));
  }
};

export const uploadProjectImage = multer({ storage, fileFilter }).fields([
  { name: 'image', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
]);

//  Add New Project

export const addUpcomingProject = async (req, res) => {
  try {
    const { title, description } = req.body;
    console.log('req.body------------>', req.body);

    const imageFile = req.files?.image?.[0];
    const pdfFile = req.files?.pdf?.[0];

    if (!title || !imageFile) {
      return res.status(400).json({ message: 'Title and image are required.' });
    }

    const pool = await connectToDatabase();

    // Check for duplicate
    // const searchValue = `%${description}%`;
    // const existing = await pool
    //   .request()
    //   .input('description', sql.VarChar(255), searchValue)
    //   .query('SELECT * FROM upcoming_projects WHERE description LIKE @description');

    // if (existing.recordset.length > 0) {
    //   return res.status(409).json({ success: false, message: 'Project already exists.' });
    // }

    // Step 1: Insert a blank project to get its ID
    const insertEmpty = await pool
      .request()
      .input('title', sql.NVarChar(255), title)
      .input('description', sql.NVarChar(sql.MAX), description || '')
      .input('image_path', sql.NVarChar(255), '')
      .input('pdf_images_path', sql.NVarChar(sql.MAX), '')
      .input('is_enabled', sql.Bit, true).query(`
        INSERT INTO upcoming_projects (title, description, image_path, pdf_images_path, is_enabled)
        OUTPUT INSERTED.*
        VALUES (@title, @description, @image_path, @pdf_images_path, @is_enabled)
      `);

    const project = insertEmpty.recordset[0];
    const projectId = project.id;

    const webpImagePath = `uploads/upcoming_projects/images_webp/${projectId}.webp`;
    const pdfImagesDir = `uploads/upcoming_projects/pdf_webp/${projectId}`;

    fs.mkdirSync(path.dirname(webpImagePath), { recursive: true });
    if (pdfFile) {
      fs.mkdirSync(pdfImagesDir, { recursive: true });
    }

    // Step 2: Convert image to WebP
    const ext = path.extname(imageFile.originalname)?.toLowerCase();

    if (ext !== '.webp') {
      await sharp(imageFile.path).webp({ quality: 80 }).toFile(webpImagePath);
      fs.unlinkSync(imageFile.path);
    } else {
      fs.renameSync(imageFile.path, webpImagePath);
    }

    // Step 3: Handle PDF file
    let pdfImagePaths = [];

    if (pdfFile) {
      pdfImagePaths = await convertPdfToImages(pdfFile.path, pdfImagesDir, projectId);
    }

    console.log('webImage path :------>', webpImagePath);
    console.log('pdfImage path :------>', pdfImagePaths);

    // Step 4: Update the project record with image paths
    await pool
      .request()
      .input('id', sql.Int, projectId)
      .input('image_path', sql.NVarChar(255), webpImagePath.replace(/\\/g, '/'))
      .input('pdf_images_path', sql.NVarChar(sql.MAX), JSON.stringify(pdfImagePaths)).query(`
        UPDATE upcoming_projects
        SET image_path = @image_path, pdf_images_path = @pdf_images_path
        WHERE id = @id
      `);

    // Respond with final data
    res.status(201).json({
      success: true,
      project: {
        ...project,
        image_path: webpImagePath.replace(/\\/g, '/'),
        pdf_images_path: pdfImagePaths,
      },
    });
  } catch (error) {
    console.error('Error adding project:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

// get Upcoming project by ID ----------------->

export const getUpcomingProjectById = async (req, res) => {
  const projectId = req.params.id;

  try {
    const pool = await connectToDatabase();
    const result = await pool.request().input('id', sql.Int, projectId).query(`
        SELECT 
          id, title, description, image_path, created_at, updated_at, is_enabled, pdf_images_path
        FROM upcoming_projects 
        WHERE id = @id
      `);

    const project = result.recordset[0];

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    // If pdf_images_path is stored as a JSON string, parse it
    if (typeof project.pdf_images_path === 'string') {
      try {
        project.pdf_images_path = JSON.parse(project.pdf_images_path);
      } catch (err) {
        console.warn('Could not parse pdf_images_path:', err.message);
        project.pdf_images_path = [];
      }
    }

    res.status(200).json({
      success: true,
      project,
    });
  } catch (error) {
    console.error('Error fetching project by ID:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching project',
    });
  }
};

// Edit Project
export const editUpcomingProject = async (req, res) => {
  try {
    const { id, title, description, is_enabled } = req.body; // Accept is_enabled here
    const imageFile = req.files?.image?.[0];
    const pdfFile = req.files?.pdf?.[0];

    if (!id || !title) {
      return res.status(400).json({ message: 'ID and Title are required.' });
    }

    const pool = await connectToDatabase();

    // Check if project exists
    const existing = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM upcoming_projects WHERE id = @id');

    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Project not found' });
    }

    let oldImagePath = existing.recordset[0].image_path;
    let oldPdfPaths = existing.recordset[0].pdf_images_path
      ? JSON.parse(existing.recordset[0].pdf_images_path)
      : [];

    let newImagePath = oldImagePath;
    let newPdfPaths = oldPdfPaths;

    if (imageFile) {
      // Delete old image if exists
      if (oldImagePath && fs.existsSync(oldImagePath)) {
        fs.unlinkSync(oldImagePath);
      }

      const imageDir = `uploads/upcoming_projects/images_webp`;
      fs.mkdirSync(imageDir, { recursive: true });

      newImagePath = `${imageDir}/${id}.webp`;

      const ext = path.extname(imageFile.originalname)?.toLowerCase();
      if (ext !== '.webp') {
        await sharp(imageFile.path).webp({ quality: 80 }).toFile(newImagePath);
        fs.unlinkSync(imageFile.path);
      } else {
        fs.renameSync(imageFile.path, newImagePath);
      }

      newImagePath = newImagePath.replace(/\\/g, '/');
    }

    if (pdfFile) {
      // Delete old PDF images if they exist
      if (oldPdfPaths.length > 0) {
        oldPdfPaths.forEach((filePath) => {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        });
      }

      const pdfImagesDir = `uploads/upcoming_projects/pdf_webp/${id}`;
      fs.mkdirSync(pdfImagesDir, { recursive: true });

      const data = new Uint8Array(fs.readFileSync(pdfFile.path));
      const pdf = await pdfjsLib.getDocument({ data }).promise;

      newPdfPaths = [];

      for (let i = 0; i < pdf.numPages; i++) {
        const page = await pdf.getPage(i + 1);
        const viewport = page.getViewport({ scale: 2.0 });

        const canvas = createCanvas(viewport.width, viewport.height);
        const context = canvas.getContext('2d');

        const renderContext = {
          canvasContext: context,
          viewport: viewport,
        };

        await page.render(renderContext).promise;

        const pngBuffer = canvas.toBuffer('image/png');
        const outputPath = path.join(pdfImagesDir, `${id}_${i + 1}.webp`);

        await sharp(pngBuffer).webp({ quality: 80 }).toFile(outputPath);
        newPdfPaths.push(outputPath.replace(/\\/g, '/'));
      }

      fs.unlinkSync(pdfFile.path);
    }
    // Build update query dynamically
    let updateQuery = `
      UPDATE upcoming_projects
      SET title = @title,
          description = @description,
          updated_at = GETDATE()
    `;

    // Build request inputs
    const request = pool
      .request()
      .input('id', sql.Int, id)
      .input('title', sql.NVarChar(255), title)
      .input('description', sql.NVarChar(sql.MAX), description || '');

    if (imageFile) {
      updateQuery += `, image_path = @image_path`;
      request.input('image_path', sql.NVarChar(255), newImagePath);
    }

    if (pdfFile) {
      updateQuery += `, pdf_images_path = @pdf_images_path`;
      request.input('pdf_images_path', sql.NVarChar(sql.MAX), JSON.stringify(newPdfPaths));
    }

    if (typeof is_enabled === 'boolean') {
      updateQuery += `, is_enabled = @is_enabled`;
      request.input('is_enabled', sql.Bit, is_enabled);
    }

    updateQuery += ` WHERE id = @id`;

    await request.query(updateQuery);

    res.status(200).json({ success: true, message: 'Project updated successfully' });
  } catch (error) {
    console.error('Error editing project:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

//  Delete Project
export const deleteUpcomingProject = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || isNaN(Number(id))) {
      return res.status(400).json({ message: 'Valid Project ID required' });
    }

    const pool = await connectToDatabase();

    // Get project to delete image
    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM upcoming_projects WHERE id = @id');

    if (result.recordset.length === 0) {
      return res.status(404).json({ message: 'Project not found' });
    }
    console.log('result in delete function ---------------->', result);

    const project = result.recordset[0];
    const imagePath = project.image_path?.trim();
    const pdfImagesPath = project.pdf_images_path;

    // Delete from DB
    await pool
      .request()
      .input('id', sql.Int, id)
      .query('DELETE FROM upcoming_projects WHERE id = @id');

    console.log('image path in delete function------------>', imagePath);

    // ✅ Delete image file if exists
    if (imagePath) {
      try {
        // await fs.access(imagePath); // check if exists
        await fsp.unlink(imagePath); // delete it
      } catch (err) {
        console.warn(`Image file not found or could not be deleted: ${imagePath}`, err.message);
      }
    }
    console.log('pdfImagesPath in delete function------------>', pdfImagesPath);

    // ✅ Delete PDF image folder if exists
    if (pdfImagesPath) {
      try {
        const parsedPaths = JSON.parse(pdfImagesPath);
        if (Array.isArray(parsedPaths) && parsedPaths.length > 0) {
          const pdfDir = path.dirname(parsedPaths[0]);
          await fsp.rm(pdfDir, { recursive: true, force: true });
          console.log('Deleted PDF image folder:', pdfDir);
        }
      } catch (err) {
        console.warn('Failed to delete PDF folder:', err.message);
      }
    }
    res.status(200).json({ success: true, message: 'Project deleted successfully' });
  } catch (error) {
    console.error('Error deleting project:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const toggleProjectStatus = async (req, res) => {
  try {
    const { id } = req.params; // Project ID from URL params
    const { isEnabled } = req.body; // boolean from request body

    if (typeof isEnabled !== 'boolean') {
      return res.status(400).json({ message: 'isEnabled boolean is required.' });
    }

    const pool = await connectToDatabase();
    await pool.request().input('id', sql.Int, id).input('is_enabled', sql.Bit, isEnabled).query(`
        UPDATE upcoming_projects
        SET is_enabled = @is_enabled
        WHERE id = @id
      `);

    res.status(200).json({ success: true, message: 'Project status updated.' });
  } catch (error) {
    console.error('Error updating project status:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

//  Get All Projects
export const getAllUpcomingProjects = async (req, res) => {
  try {
    const pool = await connectToDatabase();

    const isAdmin = req.user && (req.user.role === 'USER' || req.user.role === 'dbo');

    const query = isAdmin
      ? 'SELECT * FROM upcoming_projects WHERE is_enabled = 1 ORDER BY created_at DESC'
      : 'SELECT * FROM upcoming_projects ORDER BY created_at DESC';

    const result = await pool.request().query(query);

    res.status(200).json({ success: true, projects: result.recordset });
  } catch (error) {
    console.error('Error fetching projects:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

// Get Project Count
export const getUpcomingProjectCount = async (req, res) => {
  try {
    const pool = await connectToDatabase();
    const result = await pool.request().query('SELECT COUNT(*) AS count FROM upcoming_projects');
    res.status(200).json({ success: true, count: result.recordset[0].count });
  } catch (error) {
    console.error('Error fetching project count:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};
