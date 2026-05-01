import sql from 'mssql';
import connectToDatabase from '../../db/dbConfig.js';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import fsp from 'fs/promises';
import sharp from 'sharp';
import { createCanvas } from 'canvas';
import { createRequire } from 'module';
import { validateRequiredFields } from '../../utils/utils.js';

const require = createRequire(import.meta.url);
const pdfjsLib = require('pdfjs-dist/legacy/build/pdf.js');

async function convertPdfToImages(pdfPath, outputDir, id) {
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
    const outputWebp = path.join(outputDir, `${id}_${i + 1}.webp`);

    await sharp(pngBuffer).webp({ quality: 80 }).toFile(outputWebp);
    imagePaths.push(outputWebp.replace(/\\/g, '/'));
  }

  await fsp.unlink(pdfPath);
  return imagePaths;
}

// Set up multer storage for uploading images
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    let uploadDir = 'uploads/structure';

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
    const fileName = `structure_${Date.now()}${ext}`;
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

export const uploadBonusImage = multer({ storage, fileFilter }).fields([
  { name: 'image', maxCount: 1 },
  { name: 'pdf', maxCount: 1 },
]);

export const addBonusStructure = async (req, res) => {
  const { role, userId, userName, userRole, isDisable = false } = req.body;
  console.log('req.body', req.body);
  try {
    // Validate required fields
    const requiredFieldsResponse = await validateRequiredFields(
      { role, userId, userName, userRole },
      ['role', 'userId', 'userName', 'userRole'],
      '',
      'addBonusStructure'
    );
    if (!requiredFieldsResponse) {
      return res.status(400).json(requiredFieldsResponse?.message);
    }

    const pdfFile = req.files?.pdf?.[0]; // PDF file uploaded
    // console.log('req.files?.pdf?.[0]', req.files?.pdf?.[0]);

    const pool = await connectToDatabase();

    const checkExistingBonusStructure = await pool
      .request()
      .input('role', sql.VarChar(50), role)
      .query('select * from bonus_structures where is_disabled <> 1 and role = @role');
    if (checkExistingBonusStructure.recordset.length != 0) {
      return res
        .status(400)
        .json({ success: false, message: `Bonus Structure is already exist for ${role}` });
    }

    // Step 1: Insert a blank entry into the bonus_structures table
    const insertEmpty = await pool
      .request()
      .input('role', sql.NVarChar(255), role?.toUpperCase())
      .input('updated_at', sql.NVarChar(255), '')
      .input('pdf_path', sql.NVarChar(255), '') // Empty pdf_path initially
      .input('is_disabled', sql.Bit, Boolean(isDisable)).query(`
        INSERT INTO bonus_structures (role, pdf_path, is_disabled, updated_at, created_at)
        OUTPUT INSERTED.*
        VALUES (@role, @pdf_path, @is_disabled, GETDATE(), GETDATE())
      `);

    const bonusStructure = insertEmpty.recordset[0];
    const bonusStructureId = bonusStructure.id;

    // Step 2: Handle PDF file upload
    let pdfImagePaths = [];
    if (pdfFile) {
      const pdfImagesDir = `uploads/BonusStructures/pdf_webp/${bonusStructureId}`;
      fs.mkdirSync(pdfImagesDir, { recursive: true });

      // Convert the PDF to images and store the paths
      pdfImagePaths = await convertPdfToImages(pdfFile.path, pdfImagesDir, bonusStructureId);
    }

    // Step 3: Update the project record with the PDF paths
    await pool
      .request()
      .input('id', sql.Int, bonusStructureId)
      .input('pdf_images_path', sql.NVarChar(sql.MAX), JSON.stringify(pdfImagePaths)).query(`
        UPDATE bonus_structures
        SET pdf_path = @pdf_images_path
        WHERE id = @id
      `);

    // Respond with the final data
    res.status(201).json({
      success: true,
      BonusStructure: {
        ...bonusStructure,
        pdf_path: pdfImagePaths,
      },
    });
  } catch (error) {
    console.error('Error adding bonus structure:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const getBonusStructureByIdAndRole = async (req, res) => {
  const { id, role } = req.body;
  // if (!id || !role) {
  //   return res.status(400).json({ success: false, message: 'id or role is required' });
  // }

  try {
    const pool = await connectToDatabase();

    const roleCondition = role
      ? `and role= @role 
         and is_disabled is not null 
         and is_disabled <> 1`
      : '';
    const idCondition = id ? 'and id= @id' : '';

    const request = await pool.request();
    if (role) request.input('role', sql.VarChar(50), role);
    if (id) request.input('id', sql.Int, id);

    const query = `SELECT 
                        *
                      FROM bonus_structures 
                      WHERE role is not null ${idCondition} ${roleCondition}
                      order by created_at desc
                    `;
    const result = await request.query(query);
    // console.log('result', result);
    const BonusStructure = result?.recordsets[0];

    // console.log('BonusStructure', BonusStructure);

    if (!BonusStructure) {
      return res.status(404).json({ success: false, message: 'Bonus structure not found' });
    }

    // If pdf_images_path is stored as a JSON string, parse it
    if (typeof BonusStructure.pdf_path === 'string') {
      try {
        BonusStructure.pdf_path = JSON.parse(BonusStructure.pdf_path);
      } catch (err) {
        console.warn('Could not parse pdf_path:', err.message);
        BonusStructure.pdf_path = [];
      }
    }

    res.status(200).json({
      success: true,
      BonusStructure,
    });
  } catch (error) {
    console.error('Error fetching BonusStructure by ID:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching BonusStructure',
    });
  }
};

export const editBonusStructure = async (req, res) => {
  console.log('at the starting');
  console.log('req.file', req.file);
  try {
    const { id } = req.body;
    const pdfFile = req.files?.pdf?.[0];

    if (!id) {
      return res.status(400).json({ message: 'ID is required.' });
    }

    const pool = await connectToDatabase();

    // Check if bonus structure exists
    const existing = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM bonus_structures WHERE id = @id');

    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Bonus structure not found' });
    }

    let oldPdfPaths = existing.recordset[0].pdf_path
      ? JSON.parse(existing.recordset[0].pdf_path)
      : [];

    let newPdfPaths = oldPdfPaths;

    if (pdfFile) {
      // Delete old PDF images if they exist
      if (oldPdfPaths.length > 0) {
        oldPdfPaths.forEach((filePath) => {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        });
      }

      const pdfImagesDir = `uploads/BonusStructures/pdf_webp/${id}`;
      fs.mkdirSync(pdfImagesDir, { recursive: true });

      // Convert PDF to images
      newPdfPaths = await convertPdfToImages(pdfFile.path, pdfImagesDir, id);
    }

    // Build update query dynamically
    let updateQuery = `
      UPDATE bonus_structures
      SET updated_at = GETDATE()
    `;

    // Build request inputs
    const request = pool.request().input('id', sql.Int, id);

    if (pdfFile) {
      updateQuery += `, pdf_path = @pdf_path`;
      request.input('pdf_path', sql.NVarChar(sql.MAX), JSON.stringify(newPdfPaths));
    }

    updateQuery += ` WHERE id = @id`;

    const result = await request.query(updateQuery);
    // console.log('result', result);
    if (result) {
      return res
        .status(200)
        .json({ success: true, message: 'Bonus structure updated successfully' });
    } else {
      return res.status(200).json({ success: false, message: 'Bonus structure failed to update' });
    }
  } catch (error) {
    console.error('Error editing bonus structure:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const deleteBonusStucture = async (req, res) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ success: false, message: 'id is required' });
  }
  try {
    const pool = await connectToDatabase();

    const checkBonusStructure = await pool
      .request()
      .input('id', sql.Int, id)
      .query('select * from bonus_structures where id = @id');
    if (checkBonusStructure.recordset.length == 0) {
      return res.status(400).json({ success: false, message: 'Bonus Structure not found' });
    }

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query('delete from bonus_structures where id = @id');

    if (result.rowsAffected == 1) {
      return res
        .status(200)
        .json({ success: true, message: 'Bonus Structure deleted successfully' });
    } else {
      return res.status(400).json({ success: false, message: 'failed to delete Bonus Structure' });
    }
  } catch (error) {
    return res
      .status(400)
      .json({ success: false, message: 'Error in delete Bonus Structure', error: error.message });
  }
};

export const toggleBonusStructure = async (req, res) => {
  const { id, is_disabled } = req.body;
  // console.log('req.body------>', req.body);
  if (!id) {
    return res.status(400).json({ success: false, message: 'id required' });
  }
  try {
    const pool = await connectToDatabase();
    const checkBonus = await pool
      .request()
      .input('id', sql.Int, id)
      .query('select * from bonus_structures where id = @id');
    if (checkBonus.recordset.length == 0) {
      return res.status(400).json({ success: true, message: 'Bonus structure not Found' });
    }

    const checkExistingBonusStructure = await pool.request().input('id', sql.Int, id)
      .query(`select * from bonus_structures where role in (
              select  role from bonus_structures where id = @id
              )and is_disabled <> 1`);

    if (checkExistingBonusStructure.recordset.length != 0 && !is_disabled) {
      return res.status(400).json({
        success: false,
        message: `Bonus Structure is already Enabled for ${checkExistingBonusStructure.recordset[0]?.role}`,
      });
    }

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('is_disabled', Boolean(is_disabled))
      .query('update bonus_structures set is_disabled = @is_disabled where id = @id ');
    console.log('result', result);
    if (result?.rowsAffected[0] === 1) {
      return res.status(200).json({
        success: true,
        message: `Bonus Structure ${is_disabled == true ? 'Disabled' : 'Enabled'} successfully.`,
      });
    } else {
      return res.status(400).json({
        success: false,
        message: `Bonus Structure failed to ${is_disabled == true ? 'Disabled' : 'Enabled'} .`,
      });
    }
  } catch (error) {
    console.log('error', error.message);
    return res
      .status(400)
      .json({ success: true, message: 'Error in toggle Bonus Structure', error: error.message });
  }
};

export const addBenefitsStructure = async (req, res) => {
  const { role, userId, userName, userRole, isDisable } = req.body;
  console.log('req.body', req.body);
  try {
    // Validate required fields
    const requiredFieldsResponse = await validateRequiredFields(
      { role, userId, userName, userRole },
      ['role', 'userId', 'userName', 'userRole'],
      '',
      'addBenefitsStructure'
    );
    if (!requiredFieldsResponse) {
      return res.status(400).json(requiredFieldsResponse?.message);
    }

    const pdfFile = req.files?.pdf?.[0]; // PDF file uploaded
    // console.log('req.files?.pdf?.[0]', req.files?.pdf?.[0]);

    const pool = await connectToDatabase();

    const checkExistingBenefits = await pool
      .request()
      .input('role', sql.VarChar(50), role)
      .query('select * from benefits where is_disabled <> 1 and role = @role');
    if (checkExistingBenefits.recordset.length != 0) {
      return res
        .status(400)
        .json({ success: false, message: `Benefits is already exist for ${role}` });
    }

    // Step 1: Insert a blank entry into the benefits table
    const insertEmpty = await pool
      .request()
      .input('role', sql.NVarChar(255), role?.toUpperCase())
      .input('updated_at', sql.NVarChar(255), '')
      .input('pdf_path', sql.NVarChar(255), '') // Empty pdf_path initially
      .input('is_disabled', sql.Int, isDisable == 'true' ? 1 : 0).query(`
        INSERT INTO benefits (role, pdf_path, is_disabled, updated_at, created_at)
        OUTPUT INSERTED.*
        VALUES (@role, @pdf_path, @is_disabled, GETDATE(), GETDATE())
      `);

    const benefit = insertEmpty.recordset[0];
    const benefitId = benefit.id;

    // Step 2: Handle PDF file upload
    let pdfImagePaths = [];
    if (pdfFile) {
      const pdfImagesDir = `uploads/Benefits/pdf_webp/${benefitId}`;
      fs.mkdirSync(pdfImagesDir, { recursive: true });

      // Convert the PDF to images and store the paths
      pdfImagePaths = await convertPdfToImages(pdfFile.path, pdfImagesDir, benefitId);
    }

    // Step 3: Update the project record with the PDF paths
    await pool
      .request()
      .input('id', sql.Int, benefitId)
      .input('pdf_images_path', sql.NVarChar(sql.MAX), JSON.stringify(pdfImagePaths)).query(`
        UPDATE benefits
        SET pdf_path = @pdf_images_path
        WHERE id = @id
      `);

    // Respond with the final data
    res.status(201).json({
      success: true,
      benefit: {
        ...benefit,
        pdf_path: pdfImagePaths,
      },
    });
  } catch (error) {
    console.error('Error adding Benefits:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const getBenefitsByIdAndRole = async (req, res) => {
  const { id, role } = req.body;
  // if (!id || !role) {
  //   return res.status(400).json({ success: false, message: 'id or role is required' });
  // }

  try {
    const pool = await connectToDatabase();

    const roleCondition = role
      ? `and role= @role 
         and is_disabled is not null
         and is_disabled <> 1`
      : '';
    const idCondition = id ? 'and id= @id' : '';

    const request = await pool.request();
    if (role) request.input('role', sql.VarChar(50), role);
    if (id) request.input('id', sql.Int, id);

    const query = `SELECT 
                        *
                      FROM benefits 
                      WHERE role is not null ${idCondition} ${roleCondition}
                      order by created_at desc
                    `;
    const result = await request.query(query);
    // console.log('result', result);
    const benefits = result?.recordsets[0];

    // console.log('benefits', benefits);

    if (!benefits) {
      return res.status(404).json({ success: false, message: 'Bonus structure not found' });
    }

    // If pdf_images_path is stored as a JSON string, parse it
    if (typeof benefits.pdf_path === 'string') {
      try {
        benefits.pdf_path = JSON.parse(benefits.pdf_path);
      } catch (err) {
        console.warn('Could not parse pdf_path:', err.message);
        benefits.pdf_path = [];
      }
    }

    res.status(200).json({
      success: true,
      benefits,
    });
  } catch (error) {
    console.error('Error fetching benefits by ID:', error);
    res.status(500).json({
      success: false,
      message: 'Server error fetching benefits',
    });
  }
};

export const editBenefits = async (req, res) => {
  console.log('at the starting');
  console.log('req.file', req.file);
  try {
    const { id } = req.body;
    const pdfFile = req.files?.pdf?.[0];

    if (!id) {
      return res.status(400).json({ message: 'ID is required.' });
    }

    const pool = await connectToDatabase();

    // Check if Benefits exists
    const existing = await pool
      .request()
      .input('id', sql.Int, id)
      .query('SELECT * FROM benefits WHERE id = @id');

    if (existing.recordset.length === 0) {
      return res.status(404).json({ message: 'Benefits not found' });
    }

    let oldPdfPaths = existing.recordset[0].pdf_path
      ? JSON.parse(existing.recordset[0].pdf_path)
      : [];

    let newPdfPaths = oldPdfPaths;

    if (pdfFile) {
      // Delete old PDF images if they exist
      if (oldPdfPaths.length > 0) {
        oldPdfPaths.forEach((filePath) => {
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        });
      }

      const pdfImagesDir = `uploads/Benefits/pdf_webp/${id}`;
      fs.mkdirSync(pdfImagesDir, { recursive: true });

      // Convert PDF to images
      newPdfPaths = await convertPdfToImages(pdfFile.path, pdfImagesDir, id);
    }

    // Build update query dynamically
    let updateQuery = `
      UPDATE benefits
      SET updated_at = GETDATE()
    `;

    // Build request inputs
    const request = pool.request().input('id', sql.Int, id);

    if (pdfFile) {
      updateQuery += `, pdf_path = @pdf_path`;
      request.input('pdf_path', sql.NVarChar(sql.MAX), JSON.stringify(newPdfPaths));
    }

    updateQuery += ` WHERE id = @id`;

    const result = await request.query(updateQuery);
    // console.log('result', result);
    if (result) {
      return res.status(200).json({ success: true, message: 'Benefits updated successfully' });
    } else {
      return res.status(200).json({ success: false, message: 'Benefits failed to update' });
    }
  } catch (error) {
    console.error('Error editing Benefits:', error);
    res.status(500).json({ success: false, message: 'Internal Server Error' });
  }
};

export const deleteBenefits = async (req, res) => {
  const { id } = req.params;

  if (!id) {
    return res.status(400).json({ success: false, message: 'id is required' });
  }
  try {
    const pool = await connectToDatabase();

    const checkBenefits = await pool
      .request()
      .input('id', sql.Int, id)
      .query('select * from benefits where id = @id');
    if (checkBenefits.recordset.length == 0) {
      return res.status(400).json({ success: false, message: 'Benefits not found' });
    }

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .query('delete from benefits where id = @id');

    if (result.rowsAffected == 1) {
      return res.status(200).json({ success: true, message: 'Benefits deleted successfully' });
    } else {
      return res.status(400).json({ success: false, message: 'failed to delete Benefits' });
    }
  } catch (error) {
    return res
      .status(400)
      .json({ success: false, message: 'Error in delete Benefits', error: error.message });
  }
};

export const toggleBenefits = async (req, res) => {
  const { id, is_disabled } = req.body;
  // console.log('req.body------>', req.body);
  if (!id) {
    return res.status(400).json({ success: false, message: 'id required' });
  }
  try {
    const pool = await connectToDatabase();
    const checkBonus = await pool
      .request()
      .input('id', sql.Int, id)
      .query('select * from benefits where id = @id');
    if (checkBonus.recordset.length == 0) {
      return res.status(400).json({ success: true, message: 'Benefits not Found' });
    }

    const checkExistingBenefit = await pool.request().input('id', sql.Int, id)
      .query(`select * from benefits where role in (
              select  role from benefits where id = @id
              )and is_disabled <> 1`);

    if (checkExistingBenefit.recordset.length != 0 && !is_disabled) {
      return res.status(400).json({
        success: false,
        message: `Benefits is already Enabled for ${checkExistingBenefit.recordset[0]?.role}`,
      });
    }

    const result = await pool
      .request()
      .input('id', sql.Int, id)
      .input('is_disabled', Boolean(is_disabled))
      .query('update benefits set is_disabled = @is_disabled where id = @id ');
    // console.log('result', result);
    if (result?.rowsAffected[0] === 1) {
      return res.status(200).json({
        success: true,
        message: `Benefits ${is_disabled == true ? 'Disabled' : 'Enabled'} successfully.`,
      });
    } else {
      return res.status(400).json({
        success: false,
        message: `Benefits failed to ${is_disabled == true ? 'Disabled' : 'Enabled'} .`,
      });
    }
  } catch (error) {
    console.log('error', error.message);
    return res
      .status(400)
      .json({ success: true, message: 'Error in toggle Benefits', error: error.message });
  }
};
